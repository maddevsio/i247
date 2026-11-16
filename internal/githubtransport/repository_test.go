package githubtransport

import "testing"

func TestRepositoryAliases(t *testing.T) {
	for input, want := range map[string]string{
		"maddevsio/project-24-7":                             "maddevsio/i247",
		"MADDEVSIO/PROJECT-24-7":                             "maddevsio/i247",
		"https://github.com/maddevsio/project-24-7/issues/1": "https://github.com/maddevsio/i247/issues/1",
		"git@github.com:maddevsio/project-24-7.git":          "git@github.com:maddevsio/i247.git",
		"maddevsio/project-24-7-extra":                       "maddevsio/project-24-7-extra",
		"other/project-24-7":                                 "other/project-24-7",
		"short":                                              "short",
	} {
		if got := repositoryAlias(input); got != want {
			t.Fatalf("%s: got %s want %s", input, got, want)
		}
	}
}

func TestCanonicalRepository(t *testing.T) {
	for _, input := range []string{"Maddevsio/i247", "maddevsio/project-24-7", "https://github.com/Maddevsio/project-24-7.git", "git@github.com:maddevsio/i247.git"} {
		got, err := CanonicalRepository(input)
		if err != nil || got != "maddevsio/i247" {
			t.Fatalf("%s: %s %v", input, got, err)
		}
	}
	if _, err := CanonicalRepository("https://github.com/owner/repo/issues/1"); err == nil {
		t.Fatal("resource URL accepted as repository")
	}
}
