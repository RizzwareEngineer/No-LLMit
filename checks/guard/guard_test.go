package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

const list = `{
	"settings": ["llm/registry.py"],
	"checks": [".github/", "scripts/gate.sh", "go.mod", "eslint.config.*"]
}`

var start = map[string]string{
	listPath:           list,
	"llm/registry.py":  "MODELS = 1\n",
	"scripts/gate.sh":  "run\n",
	"scripts/dev.sh":   "start the app\n",
	"engine/go.mod":    "module engine\n",
	"engine/a_test.go": "func TestA(t *testing.T) {}\nfunc TestB(t *testing.T) {}\n",
	"web/a.test.ts":    "it('adds', () => {})\n",
}

type change map[string]string

const gone = "\x00"

type repo struct {
	t      *testing.T
	folder string
}

func (r repo) git(args ...string) {
	r.t.Helper()
	command := exec.Command("git", append([]string{"-C", r.folder, "-c", "user.name=t", "-c", "user.email=t@example.com"}, args...)...)
	if out, err := command.CombinedOutput(); err != nil {
		r.t.Fatalf("git %v: %v\n%s", args, err, out)
	}
}

func (r repo) commit(files change) {
	r.t.Helper()
	for name, text := range files {
		target := filepath.Join(r.folder, name)
		if text == gone {
			if err := os.Remove(target); err != nil {
				r.t.Fatal(err)
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			r.t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte(text), 0o644); err != nil {
			r.t.Fatal(err)
		}
	}
	r.git("add", "-A")
	r.git("commit", "-qm", "x")
}

func pullRequest(t *testing.T, files change) repo {
	t.Helper()
	r := repo{t, t.TempDir()}
	r.git("init", "-q", "-b", "main")
	r.commit(start)
	r.git("checkout", "-qb", "work")
	r.commit(files)
	r.git("checkout", "-q", "main")
	return r
}

func TestWhatIsBlocked(t *testing.T) {
	const setting, check = ", a file with frozen settings", ", a file the checks depend on"
	for name, c := range map[string]struct {
		files change
		want  []string
	}{
		"a setting changed":              {change{"llm/registry.py": "MODELS = 2\n"}, []string{`changed: "llm/registry.py"` + setting}},
		"a check deleted":                {change{"scripts/gate.sh": gone}, []string{`deleted: "scripts/gate.sh"` + check}},
		"a check moved away":             {change{"scripts/gate.sh": gone, "scripts/old.sh": "run\n"}, []string{`deleted: "scripts/gate.sh"` + check}},
		"a file moved in":                {change{"scripts/dev.sh": gone, "eslint.config.mjs": "start the app\n"}, []string{`added: "eslint.config.mjs"` + check}},
		"a file in a protected folder":   {change{".github/workflows/new.yml": "x\n"}, []string{`added: ".github/workflows/new.yml"` + check}},
		"a protected name in new folder": {change{"new/deep/go.mod": "module x\n"}, []string{`added: "new/deep/go.mod"` + check}},
		"names that only look protected": {change{"my-go.mod.txt": "x\n", "scripts/gate.sh.md": "x\n", "web/.github/x": "x\n", "web/scripts/gate.sh": "x\n", "web/llm/registry.py": "x\n"}, nil},
		"an ordinary file":               {change{"scripts/dev.sh": "x\n", "engine/b_test.go": "func TestC(t *testing.T) {}\n"}, nil},
		"unusual names":                  {change{".github/a b": "x\n", ".github/a\"b": "x\n", ".github/ü": "x\n", ".github/a\n::x": "x\n"}, []string{`added: ".github/a\n::x"` + check, `added: ".github/a b"` + check, `added: ".github/a\"b"` + check, `added: ".github/ü"` + check}},
		"a removed test":                 {change{"engine/a_test.go": "func TestA(t *testing.T) {}\n"}, []string{`removed: the test "TestB" from "engine/a_test.go"`}},
		"a renamed test":                 {change{"engine/a_test.go": "func TestA(t *testing.T) {}\nfunc TestC(t *testing.T) {}\n"}, nil},
		"a replaced test":                {change{"engine/a_test.go": "func TestA(t *testing.T) {}\nfunc TestC(t *testing.T) { easier() }\n"}, []string{`removed: the test "TestB" from "engine/a_test.go"`}},
		"a moved test":                   {change{"engine/a_test.go": "func TestA(t *testing.T) {}\n", "engine/b_test.go": "func TestB(t *testing.T) {}\n"}, nil},
		"a test switched off":            {change{"web/a.test.ts": "it.skip('adds', () => {})\n"}, []string{`removed: the test "adds" from "web/a.test.ts"`}},
	} {
		t.Run(name, func(t *testing.T) {
			r := pullRequest(t, c.files)
			lines, passes, err := judge(r.folder, "main", "work", "", "owner")
			if err != nil {
				t.Fatal(err)
			}
			if passes != (c.want == nil) {
				t.Errorf("passes: %v", passes)
			}
			last := "Nothing protected changed and no test was removed."
			if c.want != nil {
				last = "Blocked. If this is meant to happen, ask the owner to add the label locks-changed."
			}
			if want := append(slices.Clone(c.want), last); !slices.Equal(lines, want) {
				t.Errorf("got\n%s\nwant\n%s", strings.Join(lines, "\n"), strings.Join(want, "\n"))
			}
		})
	}
}

func TestOnlyTheOwnersLabelLetsAPullRequestThrough(t *testing.T) {
	r := pullRequest(t, change{"llm/registry.py": "MODELS = 2\n"})
	for _, c := range []struct {
		labelledBy, owner string
		passes            bool
	}{{"owner", "owner", true}, {"somebody", "owner", false}, {"", "owner", false}, {"", "", false}} {
		lines, passes, err := judge(r.folder, "main", "work", c.labelledBy, c.owner)
		if err != nil {
			t.Fatal(err)
		}
		if passes != c.passes || len(lines) != 2 || !strings.Contains(lines[0], "llm/registry.py") {
			t.Errorf("labelled by %q, owner %q: passes %v, %q", c.labelledBy, c.owner, passes, lines)
		}
	}
}

func TestWhatMainChangedSinceIsNotBlamedOnThePullRequest(t *testing.T) {
	r := pullRequest(t, change{"scripts/dev.sh": "x\n"})
	r.commit(change{"llm/registry.py": "MODELS = 2\n", "engine/a_test.go": gone})
	if lines, passes, err := judge(r.folder, "main", "work", "", "owner"); err != nil || !passes {
		t.Errorf("passes %v, %q, %v", passes, lines, err)
	}
}

func TestWhatCannotBeJudgedIsAnError(t *testing.T) {
	r := pullRequest(t, change{"scripts/dev.sh": "x\n"})
	for _, commits := range [][2]string{{"main", "nowhere"}, {"nowhere", "work"}, {"main", ""}, {"", "work"}} {
		if _, passes, err := judge(r.folder, commits[0], commits[1], "owner", "owner"); err == nil || passes {
			t.Errorf("%q: passes %v, error %v", commits, passes, err)
		}
	}
	for _, text := range []string{gone, "no list", `{"settings": ["a/b"]}`, `{"checks": ["a/b"]}`} {
		r.commit(change{listPath: "\n"})
		r.commit(change{listPath: text})
		if _, passes, err := judge(r.folder, "main", "work", "owner", "owner"); err == nil || passes {
			t.Errorf("list %q: passes %v, error %v", text, passes, err)
		}
	}
}

func TestEveryPathOnTheRealListExists(t *testing.T) {
	root := filepath.Join("..", "..")
	protected, err := readList(root)
	if err != nil {
		t.Fatal(err)
	}
	for _, entry := range append(protected.Settings, protected.Checks...) {
		if !strings.Contains(entry, "/") {
			continue
		}
		if _, err := os.Stat(filepath.Join(root, entry)); err != nil {
			t.Error(err)
		}
	}
	for _, entry := range protected.Settings {
		if !strings.Contains(entry, "/") || strings.HasSuffix(entry, "/") {
			t.Errorf("%s is not the exact path of a file", entry)
		}
	}
}

func TestTheProgramFailsUnlessThePullRequestMayGoThrough(t *testing.T) {
	r := pullRequest(t, change{"llm/registry.py": "MODELS = 2\n"})
	for _, c := range []struct {
		head, labelledBy string
		passes           bool
	}{{"work", "", false}, {"work", "owner", true}, {"nowhere", "owner", false}, {"main", "", true}} {
		command := exec.Command("go", "run", ".", r.folder, "main", c.head)
		command.Env = append(os.Environ(), "LABELLED_BY="+c.labelledBy, "OWNER=owner")
		if out, err := command.CombinedOutput(); (err == nil) != c.passes {
			t.Errorf("%s labelled by %q: %v\n%s", c.head, c.labelledBy, err, out)
		}
	}
}
