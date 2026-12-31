package prtests

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"testing"
)

func TestChanged(t *testing.T) {
	repo := t.TempDir()
	git := func(args ...string) {
		t.Helper()
		command := exec.Command("git", append([]string{"-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com"}, args...)...)
		if out, err := command.CombinedOutput(); err != nil {
			t.Fatalf("git %v: %v\n%s", args, err, out)
		}
	}
	commit := func(files map[string]string) {
		t.Helper()
		git("rm", "-rq", "--ignore-unmatch", ".")
		for name, text := range files {
			target := filepath.Join(repo, name)
			if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
				t.Fatal(err)
			}
			if err := os.WriteFile(target, []byte(text), 0o644); err != nil {
				t.Fatal(err)
			}
		}
		git("add", "-A")
		git("commit", "-qm", "x")
	}
	git("init", "-q")
	commit(map[string]string{
		"a/stays_test.go":  "func TestStays(t *testing.T) {\n\told()\n}\n",
		"a/gone_test.go":   "func TestGone(t *testing.T) {}\nfunc TestMoves(t *testing.T) {}\n",
		"b/test_x.py":      "def test_cut():\n    pass\n",
		"w/x.test.ts":      "it('is switched off', () => {})\n",
		"w/not-a-test.ts":  "it('is no test', () => {})\n",
		"a/twice1_test.go": "func TestTwice(t *testing.T) {}\n",
		"a/twice2_test.go": "func TestTwice(t *testing.T) {}\n",
		"a/name_test.go":   "func TestOldName(t *testing.T) {\n\tsame()\n}\n\nfunc TestReplaced(t *testing.T) {\n\told()\n}\n\nfunc TestStartsTheSame(t *testing.T) {\n\tsame()\n\told()\n}\n",
		"b/test_name.py":   "def test_old_name():\n    same()\n",
		"w/name.test.ts":   "it('old name', () => {\n  same();\n});\n\nit('emptied', () => check());\n",
	})
	git("tag", "base")
	commit(map[string]string{
		"a/stays_test.go":  "func TestStays(t *testing.T) {\n\tnew()\n}\n",
		"a/new_test.go":    "func TestMoves(t *testing.T) {}\nfunc TestNew(t *testing.T) {}\nfunc TestMain(m *testing.M) {}\nfunc helper() {}\n",
		"b/test_x.py":      "async def test_new():\n    pass\n",
		"w/x.test.ts":      "it.skip('is switched off', () => {})\n  test.each([1, 2])('doubles %s', () => {})\nit.each<number>([\n  1,\n])('spread out %s', () => {})\nit.each<number>([1])('typed %s', () => {})\n",
		"w/z.test.mjs":     "test('in node', () => {})\n",
		"a/fuzz_test.go":   "func FuzzNew(f *testing.F) {}\nfunc ExampleNew() {}\n",
		"w/y.spec.ts":      "test(`opens ${name}`, async () => {})\ntest(\"it's open\", async () => {})\n",
		"a/twice1_test.go": "func TestTwice(t *testing.T) {}\n",
		"a/name_test.go":   "func TestNewName(t *testing.T) {\n\tsame()\n}\n\nfunc TestReplacement(t *testing.T) {\n\tnew()\n}\n\nfunc TestEndsOtherwise(t *testing.T) {\n\tsame()\n\tnew()\n}\n",
		"b/test_name.py":   "def test_new_name():\n    same()\n\n\ndef test_after_it():\n    pass\n",
		"w/name.test.ts":   "it('new name', () => {\n  same();\n});\n\nit('checks nothing', () => {});\n",
	})

	added, removed, err := Changed(repo, "base", "HEAD")
	if err != nil {
		t.Fatal(err)
	}
	if want := []Test{{"a/fuzz_test.go", "FuzzNew"}, {"a/fuzz_test.go", "ExampleNew"}, {"a/name_test.go", "TestReplacement"}, {"a/name_test.go", "TestEndsOtherwise"}, {"a/new_test.go", "TestNew"}, {"b/test_name.py", "test_after_it"}, {"b/test_x.py", "test_new"}, {"w/name.test.ts", "checks nothing"}, {"w/x.test.ts", "doubles %s"}, {"w/x.test.ts", "spread out %s"}, {"w/x.test.ts", "typed %s"}, {"w/y.spec.ts", "opens ${name}"}, {"w/y.spec.ts", "it's open"}, {"w/z.test.mjs", "in node"}}; !reflect.DeepEqual(added, want) {
		t.Errorf("added %q, want %q", added, want)
	}
	if want := []Test{{"a/gone_test.go", "TestGone"}, {"a/name_test.go", "TestReplaced"}, {"a/name_test.go", "TestStartsTheSame"}, {"a/twice2_test.go", "TestTwice"}, {"b/test_x.py", "test_cut"}, {"w/name.test.ts", "emptied"}, {"w/x.test.ts", "is switched off"}}; !reflect.DeepEqual(removed, want) {
		t.Errorf("removed %q, want %q", removed, want)
	}
}

func TestChangedReportsAnUnknownCommit(t *testing.T) {
	for _, base := range []string{"nowhere", ""} {
		if _, _, err := Changed("..", base, "HEAD"); err == nil {
			t.Errorf("no error for %q", base)
		}
	}
}

func TestCompareRefusesAFileNameThatGitWritesInQuotes(t *testing.T) {
	if _, _, err := compare("diff --git \"a/q\\\"x_test.go\" \"b/q\\\"x_test.go\"\n@@ -1 +0,0 @@\n-func TestGone(t *testing.T) {}\n"); err == nil {
		t.Error("no error")
	}
}
