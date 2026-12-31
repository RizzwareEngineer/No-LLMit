package main

import (
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path"
	"regexp"
	"slices"
	"strings"

	"github.com/rizzwareengineer/no-LLMit/checks/prtests"
)

var filledIn = regexp.MustCompile(`\$\{[^}]*\}?|\$[a-zA-Z_][\w.]*|%[a-zA-Z%#$]|\\.`)

func main() {
	if err := check(".", os.Getenv("BASE_SHA"), os.Getenv("HEAD_SHA"), os.Getenv("PR_TEXT"), os.Stdout); err != nil {
		fmt.Println(err)
		os.Exit(1)
	}
}

func check(repo, base, head, text string, out io.Writer) error {
	added, _, err := prtests.Changed(repo, base, head)
	if err != nil {
		return err
	}
	if len(added) == 0 {
		fmt.Fprintln(out, "This pull request adds no test.")
		return nil
	}
	tree, err := os.MkdirTemp("", "new-tests-")
	if err != nil {
		return err
	}
	defer run(repo, "git", "worktree", "remove", "--force", tree)
	if err := run(repo, "git", "worktree", "add", "--detach", tree, head); err != nil {
		return err
	}

	installFailure, buildFailure := prepare(path.Join(tree, "web"), added)
	if installFailure != nil || buildFailure != nil {
		return errors.Join(installFailure, buildFailure)
	}
	var problems []error
	for _, test := range added {
		if err := runTest(tree, test); err != nil {
			problems = append(problems, fmt.Errorf("%s: %s\n  This new test fails on the pull request's own code, or this machine can't run it. Make it pass.\n%w", test.File, test.Name, err))
		}
	}
	if len(problems) > 0 {
		return errors.Join(problems...)
	}

	testFiles := strings.ReplaceAll(strings.Join(prtests.Files, " "), ":/", ":!/")
	putOldCodeBack := "git restore --staged --worktree --source " + base + "..." + head + " -- . :!*/testdata/* :!*/tests/* :!*conftest.py :!web/playwright.config.ts :!web/vitest.config.ts " + testFiles
	if err := run(tree, strings.Fields(putOldCodeBack)...); err != nil {
		return err
	}
	installFailure, buildFailure = prepare(path.Join(tree, "web"), added)
	if installFailure != nil {
		return installFailure
	}
	for _, test := range added {
		excuse := regexp.MustCompile(`(?m)^[ \t]*Passes on the old code: ` + regexp.QuoteMeta(test.Name) + `:[ \t]*[^\s<].*$`).FindString(text)
		if buildFailure != nil && inBrowser(test) || runTest(tree, test) != nil {
			fmt.Fprintf(out, "Good: %s: %s passes with the change and fails without it.\n", test.File, test.Name)
		} else if excuse != "" {
			fmt.Fprintf(out, "Accepted: %s: %s\n", test.File, strings.TrimSpace(excuse))
		} else {
			problems = append(problems, fmt.Errorf("%s: %s\n  This new test passes, or is skipped, even without the change in this pull request, so it does not prove that the change works.\n  Make it test what the change does. If it tests something that already worked, put this line in the pull request text, with your reason:\n  Passes on the old code: %[2]s: <reason>", test.File, test.Name))
		}
	}
	return errors.Join(problems...)
}

func run(folder string, args ...string) error {
	command := exec.Command(args[0], args[1:]...)
	command.Dir = folder
	if out, err := command.CombinedOutput(); err != nil {
		return fmt.Errorf("%s: %w\n%s", strings.Join(args, " "), err, out)
	}
	return nil
}

func inBrowser(test prtests.Test) bool { return strings.HasPrefix(test.File, "web/tests/") }

func needsNode(test prtests.Test) bool {
	return strings.HasPrefix(test.File, "web/") || strings.HasPrefix(test.File, "scripts/")
}

func prepare(web string, added []prtests.Test) (installFailure, buildFailure error) {
	if !slices.ContainsFunc(added, needsNode) {
		return nil, nil
	}
	if err := run(web, "npm", "ci"); err != nil || !slices.ContainsFunc(added, inBrowser) {
		return err, nil
	}
	if err := run(web, "npx", "playwright", "install", "--with-deps", "chromium"); err != nil {
		return err, nil
	}
	return nil, run(web, "env", "NEXT_DIST_DIR=.next-e2e", "NEXT_PUBLIC_API_URL=http://localhost:8190", "NEXT_TELEMETRY_DISABLED=1", "npx", "next", "build")
}

func runTest(tree string, test prtests.Test) error {
	if folder, args := command(test); args != nil {
		return run(path.Join(tree, folder), args...)
	}
	return errors.New("this check knows no command for a test in this place: move the test, or add a command to checks/newtests")
}

func command(test prtests.Test) (folder string, args []string) {
	top, file, _ := strings.Cut(test.File, "/")
	pattern := "(^| )" + strings.ReplaceAll(regexp.QuoteMeta(filledIn.ReplaceAllString(test.Name, "\n")), "\n", ".*") + "$"
	switch place := top + " " + path.Ext(file); {
	case strings.HasPrefix(test.File, "engine/api/"):
		return top, []string{"go", "test", "-count=1", "-race", "-run", "^" + test.Name + "$", "./" + path.Dir(file)}
	case place == "engine .go", place == "checks .go":
		return top, []string{"go", "test", "-count=1", "-run", "^" + test.Name + "$", "./" + path.Dir(file)}
	case place == "llm .py", place == "dataset .py":
		return top, append(strings.Fields("uv run --quiet --python 3.11 --no-project --with-requirements requirements-dev.txt pytest -q -p no:cacheprovider"), file+"::"+test.Name)
	case strings.HasPrefix(test.File, "web/src/"):
		return "web", []string{"npx", "vitest", "run", file, "-t", pattern}
	case inBrowser(test):
		return "web", []string{"npx", "playwright", "test", file, "-g", pattern}
	case place == "scripts .mjs":
		return ".", []string{"node", "--test", "--test-name-pattern", pattern, test.File}
	}
	return "", nil
}
