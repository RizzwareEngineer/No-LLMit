package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/rizzwareengineer/no-LLMit/checks/prtests"
)

const (
	module     = "module example.com/engine\n\ngo 1.25\n"
	oldPrice   = "package shop\n\nfunc Price() int { return 1 }\n"
	newPrice   = "package shop\n\nfunc Price() int { return 2 }\n"
	oldTest    = "package shop\n\nimport \"testing\"\n\nfunc TestOld(t *testing.T) {}\n"
	strongTest = "package shop\n\nimport \"testing\"\n\nfunc TestPrice(t *testing.T) {\n\tif Price() != 2 {\n\t\tt.Fatal(\"wrong price\")\n\t}\n}\n"
	weakTest   = "package shop\n\nimport \"testing\"\n\nfunc TestPrice(t *testing.T) {\n\tPrice()\n}\n"
	brokenTest = "package shop\n\nimport \"testing\"\n\nfunc TestPrice(t *testing.T) {\n\tt.Fatal(\"never right\")\n}\n"
)

func git(t *testing.T, repo string, args ...string) string {
	t.Helper()
	command := exec.Command("git", append([]string{"-C", repo, "-c", "user.name=t", "-c", "user.email=t@example.com"}, args...)...)
	out, err := command.CombinedOutput()
	if err != nil {
		t.Fatalf("git %v: %v\n%s", args, err, out)
	}
	return string(out)
}

func commit(t *testing.T, repo string, files map[string]string) {
	t.Helper()
	git(t, repo, "rm", "-rq", "--ignore-unmatch", ".")
	for name, text := range files {
		target := filepath.Join(repo, name)
		if err := os.MkdirAll(filepath.Dir(target), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(target, []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	git(t, repo, "add", "-A")
	git(t, repo, "commit", "-qm", "x")
}

func TestCheck(t *testing.T) {
	old := map[string]string{"engine/go.mod": module, "engine/shop/price.go": oldPrice, "engine/shop/old_test.go": oldTest}
	changed := func(changes map[string]string) map[string]string {
		files := map[string]string{"engine/go.mod": module, "engine/shop/price.go": newPrice, "engine/shop/old_test.go": oldTest}
		for name, text := range changes {
			files[name] = text
		}
		return files
	}
	const passesOnOldCode, failsOnNewCode = "without the change", "own code"
	for name, test := range map[string]struct {
		old, new map[string]string
		text     string
		problem  string
		printed  string
	}{
		"no added test":                    {new: changed(nil), printed: "adds no test"},
		"fails on the old code":            {new: changed(map[string]string{"engine/shop/new_test.go": strongTest}), printed: "TestPrice"},
		"passes on the old code":           {new: changed(map[string]string{"engine/shop/new_test.go": weakTest}), problem: passesOnOldCode},
		"passes there, named with reason":  {new: changed(map[string]string{"engine/shop/new_test.go": weakTest}), text: "Hello\r\nPasses on the old code: TestPrice: nothing guarded it\r\n", printed: "Passes on the old code: TestPrice: nothing guarded it"},
		"passes there, named, no reason":   {new: changed(map[string]string{"engine/shop/new_test.go": weakTest}), text: "Passes on the old code: TestPrice: \r\n", problem: passesOnOldCode},
		"passes there, reason not filled":  {new: changed(map[string]string{"engine/shop/new_test.go": weakTest}), text: "Passes on the old code: TestPrice: <reason>", problem: passesOnOldCode},
		"passes there, another one named":  {new: changed(map[string]string{"engine/shop/new_test.go": weakTest}), text: "Passes on the old code: TestPrices: nothing guarded it", problem: passesOnOldCode},
		"fails on the new code":            {new: changed(map[string]string{"engine/shop/new_test.go": brokenTest}), problem: failsOnNewCode},
		"fails on the new code, but named": {new: changed(map[string]string{"engine/shop/new_test.go": brokenTest}), text: "Passes on the old code: TestPrice: nothing guarded it", problem: failsOnNewCode},
		"does not compile on the old code": {new: changed(map[string]string{"engine/shop/cost.go": "package shop\n\nfunc Cost() int { return 3 }\n", "engine/shop/new_test.go": strings.Replace(weakTest, "Price()", "Cost()", 1)})},
		"in a folder that is new too":      {new: changed(map[string]string{"engine/cart/cart.go": strings.Replace(newPrice, "shop", "cart", 1), "engine/cart/cart_test.go": strings.Replace(strongTest, "shop", "cart", 1)})},
		"one name in two files, one weak": {
			new:     changed(map[string]string{"engine/shop/new_test.go": strongTest, "engine/cart/cart_test.go": "package cart\n\nimport \"testing\"\n\nfunc TestPrice(t *testing.T) {}\n"}),
			problem: "engine/cart/cart_test.go: TestPrice\n",
		},
		"a deleted file is back": {
			old: map[string]string{"engine/go.mod": module, "engine/shop/old_test.go": oldTest, "engine/shop/gone.txt": "x"},
			new: map[string]string{"engine/go.mod": module, "engine/shop/old_test.go": oldTest, "engine/shop/gone_test.go": "package shop\n\nimport (\n\t\"os\"\n\t\"testing\"\n)\n\nfunc TestGone(t *testing.T) {\n\tif _, err := os.Stat(\"gone.txt\"); err == nil {\n\t\tt.Fatal(\"still there\")\n\t}\n}\n"},
		},
		"what only tests use stays": {
			new:     changed(map[string]string{"engine/shop/testdata/x.txt": "x", "engine/shop/data_test.go": "package shop\n\nimport (\n\t\"os\"\n\t\"testing\"\n)\n\nfunc TestData(t *testing.T) {\n\tif _, err := os.Stat(\"testdata/x.txt\"); err != nil {\n\t\tt.Fatal(err)\n\t}\n}\n"}),
			problem: passesOnOldCode,
		},
		"a place without a known command": {new: changed(map[string]string{"tools/new_test.go": strongTest}), problem: "tools/new_test.go"},
	} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			repo := t.TempDir()
			git(t, repo, "init", "-q")
			if test.old == nil {
				test.old = old
			}
			commit(t, repo, test.old)
			git(t, repo, "tag", "base")
			commit(t, repo, test.new)

			var out strings.Builder
			err := check(repo, "base", "HEAD", test.text, &out)

			if test.problem == "" && err != nil {
				t.Errorf("blocked: %v", err)
			}
			if test.problem != "" && (err == nil || !strings.Contains(err.Error(), test.problem)) {
				t.Errorf("error %v, want one that says %q", err, test.problem)
			}
			if !strings.Contains(out.String(), test.printed) {
				t.Errorf("printed %q, want %q in it", out.String(), test.printed)
			}
			if trees := git(t, repo, "worktree", "list"); strings.Count(trees, "\n") != 1 {
				t.Errorf("a worktree is left:\n%s", trees)
			}
			if status := git(t, repo, "status", "--porcelain"); status != "" {
				t.Errorf("the caller's files changed:\n%s", status)
			}
		})
	}
}

func TestCheckReportsAMissingCommit(t *testing.T) {
	repo := t.TempDir()
	git(t, repo, "init", "-q")
	commit(t, repo, map[string]string{"a": "a"})
	if err := check(repo, "", "HEAD", "", &strings.Builder{}); err == nil {
		t.Error("no error")
	}
}

func TestCommand(t *testing.T) {
	const name, pattern = `it\'s "[${x}]" $y.z (%s) 5%`, `(^| )it.*s "\[.*\]" .* \(.*\) 5%$`
	pytest := strings.Fields("uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider")
	for file, want := range map[string]struct {
		name, folder string
		args         []string
	}{
		"engine/api/a_test.go":      {"TestA", "engine", []string{"go", "test", "-count=1", "-race", "-run", "^TestA$", "./api"}},
		"engine/main_test.go":       {"TestA", "engine", []string{"go", "test", "-count=1", "-run", "^TestA$", "./."}},
		"checks/prtests/a_test.go":  {"TestA", "checks", []string{"go", "test", "-count=1", "-run", "^TestA$", "./prtests"}},
		"llm/tests/test_a.py":       {"test_a", "llm", append(pytest[:len(pytest):len(pytest)], "tests/test_a.py::test_a")},
		"dataset/tests/test_a.py":   {"test_a", "dataset", append(pytest[:len(pytest):len(pytest)], "tests/test_a.py::test_a")},
		"web/src/lib/a.test.ts":     {name, "web", []string{"npx", "vitest", "run", "src/lib/a.test.ts", "-t", pattern}},
		"web/tests/a.spec.ts":       {name, "web", []string{"npx", "playwright", "test", "tests/a.spec.ts", "-g", pattern}},
		"scripts/a.test.mjs":        {name, ".", []string{"node", "--test", "--test-name-pattern", pattern, "scripts/a.test.mjs"}},
		"web/a.test.ts":             {name: name},
		"dataset/tests/a.test.mjs":  {name: name},
		"scripts/a_test.go":         {name: "TestA"},
		"engine/tools/test_tool.py": {name: "test_a"},
	} {
		folder, args := command(prtests.Test{File: file, Name: want.name})
		if folder != want.folder || !reflect.DeepEqual(args, want.args) {
			t.Errorf("%s: %q in %q, want %q in %q", file, args, folder, want.args, want.folder)
		}
	}
}

func TestCheckPutsBackTheCodeThePullRequestStartedFrom(t *testing.T) {
	repo := t.TempDir()
	git(t, repo, "init", "-q", "-b", "main")
	commit(t, repo, map[string]string{"engine/go.mod": module, "engine/shop/price.go": oldPrice})
	git(t, repo, "checkout", "-qb", "work")
	commit(t, repo, map[string]string{"engine/go.mod": module, "engine/shop/price.go": newPrice, "engine/shop/new_test.go": strongTest})
	git(t, repo, "checkout", "-q", "main")
	commit(t, repo, map[string]string{"engine/go.mod": module, "engine/shop/price.go": newPrice})
	if err := check(repo, "main", "work", "", &strings.Builder{}); err != nil {
		t.Error(err)
	}
}
