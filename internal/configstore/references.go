package configstore

import "slices"

func validateReferences(data map[string]any) error {
	for _, name := range []string{"projects", "profiles", "roles"} {
		if len(dictionary(data[name])) == 0 {
			return problem(name, "at least one entry required")
		}
	}
	roles, profiles := dictionary(data["roles"]), dictionary(data["profiles"])
	if _, exists := roles["root"]; exists {
		return problem("roles.root", "Role root was renamed; use supervisor")
	}
	for name, value := range roles {
		profile := text(dictionary(value)["profile"])
		if _, exists := profiles[profile]; !exists {
			return problem("roles."+name+".profile", "Unknown profile: "+profile)
		}
	}
	coordinator := text(dictionary(data["topology"])["coordinator"])
	role, exists := roles[coordinator]
	if !exists {
		return problem("topology.coordinator", "Unknown coordinator role: "+coordinator)
	}
	for _, permission := range array(dictionary(role)["permissions"]) {
		if slices.Contains([]any{"github.decision", "verification.run", "work.submit", "review.record", "acceptance.record"}, permission) {
			return problem("roles."+coordinator+".permissions", "Coordinator cannot own specialist assignments")
		}
	}
	return nil
}
