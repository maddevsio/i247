package configstore

import "strings"

func validateSemantics(data map[string]any) error {
	if err := validateOperatingPolicy(dictionary(data["policy"]), "policy"); err != nil {
		return err
	}
	for id, value := range dictionary(data["projects"]) {
		project := dictionary(value)
		path := "projects." + id
		if err := validateOperatingPolicy(dictionary(project["policy"]), path+".policy"); err != nil {
			return err
		}
		readiness := dictionary(project["githubReadiness"])
		ci := dictionary(readiness["ciSource"])
		if ci != nil && ci["repository"] != readiness["repository"] {
			return problem(path+".githubReadiness.ciSource", "Readiness CI repository must match")
		}
		if err := uniqueNames(array(project["priorities"]), "name", path+".priorities"); err != nil {
			return err
		}
		if err := uniqueNames(array(project["findingClasses"]), "", path+".findingClasses"); err != nil {
			return err
		}
	}
	for role, value := range dictionary(data["roles"]) {
		if err := uniqueNames(array(dictionary(value)["permissions"]), "", "roles."+role+".permissions"); err != nil {
			return err
		}
	}
	return nil
}

func validateOperatingPolicy(policy map[string]any, path string) error {
	if number(policy["ciWaitInitialMs"]) > number(policy["ciWaitMaxMs"]) {
		return problem(path+".ciWaitInitialMs", "CI initial interval must not exceed maximum")
	}
	labels := []any{strings.ToLower(text(policy["taskReadyLabel"])), strings.ToLower(text(policy["taskWaitingLabel"])), strings.ToLower(text(policy["taskBacklogLabel"]))}
	return uniqueNames(labels, "", path+".labels")
}

func uniqueNames(values []any, member, path string) error {
	seen := make(map[string]bool)
	for _, value := range values {
		name := text(value)
		if object := dictionary(value); object != nil {
			name = text(object[member])
		}
		if seen[name] {
			return problem(path, "values must be unique")
		}
		seen[name] = true
	}
	return nil
}
