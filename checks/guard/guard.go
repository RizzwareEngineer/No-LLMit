package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"slices"
	"strings"

	"github.com/rizzwareengineer/no-LLMit/checks/prtests"
)

const listPath = ".github/locked-values.json"

type protectedFiles struct{ Settings, Checks []string }

func main() {
	if len(os.Args) != 4 {
		fmt.Println("usage: guard REPO BASE_COMMIT HEAD_COMMIT")
		os.Exit(2)
	}
	lines, passes, err := judge(os.Args[1], os.Args[2], os.Args[3], os.Getenv("LABELLED_BY"), os.Getenv("OWNER"))
	if err != nil {
		fmt.Println("The pull request could not be checked:", err)
		os.Exit(2)
	}
	fmt.Println(strings.Join(lines, "\n"))
	if !passes {
		os.Exit(1)
	}
}

func judge(repo, base, head, labelledBy, owner string) (lines []string, passes bool, err error) {
	if base == "" || head == "" {
		return nil, false, errors.New("the base commit or the head commit is missing")
	}
	list, err := readList(repo)
	if err != nil {
		return nil, false, err
	}
	lines, err = protectedChanges(repo, base, head, list)
	if err != nil {
		return nil, false, err
	}
	_, removed, err := prtests.Changed(repo, base, head)
	if err != nil {
		return nil, false, fmt.Errorf("looking for removed tests: %w", err)
	}
	for _, test := range removed {
		lines = append(lines, fmt.Sprintf("removed: the test %q from %q", test.Name, test.File))
	}
	switch {
	case len(lines) == 0:
		return []string{"Nothing protected changed and no test was removed."}, true, nil
	case labelledBy != "" && labelledBy == owner:
		return append(lines, "Let through: the owner added the label locks-changed."), true, nil
	}
	return append(lines, "Blocked. If this is meant to happen, ask the owner to add the label locks-changed."), false, nil
}

func readList(repo string) (list protectedFiles, err error) {
	text, err := os.ReadFile(filepath.Join(repo, listPath))
	if err != nil {
		return list, err
	}
	if err := json.Unmarshal(text, &list); err != nil {
		return list, fmt.Errorf("%s: %w", listPath, err)
	}
	if len(list.Settings) == 0 || len(list.Checks) == 0 {
		return list, fmt.Errorf("%s: settings or checks is empty", listPath)
	}
	return list, nil
}

func protectedChanges(repo, base, head string, list protectedFiles) (lines []string, err error) {
	out, err := exec.Command("git", "-C", repo, "diff", "-z", "--name-status", "--no-renames", base+"..."+head, "--").Output()
	if err != nil {
		return nil, fmt.Errorf("comparing %q with %q: %w", base, head, err)
	}
	verbs := map[string]string{"A": "added", "D": "deleted"}
	fields := strings.Split(string(out), "\x00")
	for i := 0; i+1 < len(fields); i += 2 {
		verb, file := verbs[fields[i]], fields[i+1]
		if verb == "" {
			verb = "changed"
		}
		if slices.Contains(list.Settings, file) {
			lines = append(lines, fmt.Sprintf("%s: %q, a file with frozen settings", verb, file))
		} else if slices.ContainsFunc(list.Checks, func(entry string) bool { return covers(entry, file) }) {
			lines = append(lines, fmt.Sprintf("%s: %q, a file the checks depend on", verb, file))
		}
	}
	return lines, nil
}

func covers(entry, file string) bool {
	if strings.HasSuffix(entry, "/") {
		return strings.HasPrefix(file, entry)
	}
	if strings.Contains(entry, "/") {
		return entry == file
	}
	matched, err := path.Match(entry, path.Base(file))
	return matched || err != nil
}
