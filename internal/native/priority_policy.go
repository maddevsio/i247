package native

import (
	"cmp"
	"slices"
	"strconv"
	"strings"

	"github.com/maddevsio/i247/internal/fault"
)

// PriorityDefinition is a configured policy. Nil pointers preserve omitted keys;
// legacy string priorities project to Name only before receiving their fallback rank.
type PriorityDefinition struct {
	Name                  string   `json:"name"`
	Option                *string  `json:"option,omitempty"`
	Rank                  *float64 `json:"rank,omitempty"`
	BlocksOtherDeliveries *bool    `json:"blocksOtherDeliveries,omitempty"`
	CIPrecedence          *bool    `json:"ciPrecedence,omitempty"`
	UseCapacityReserve    *bool    `json:"useCapacityReserve,omitempty"`
	UrgentMessages        *bool    `json:"urgentMessages,omitempty"`
}

// RankedPriority retains optional configuration with an effective numeric rank.
type RankedPriority struct {
	PriorityDefinition
	Rank float64 `json:"rank"`
}

// RankedPriorities uses stable configuration order to break equal numeric ranks.
func RankedPriorities(priorities []PriorityDefinition) []RankedPriority {
	result := make([]RankedPriority, 0, len(priorities))
	for index, priority := range priorities {
		rank := float64(len(priorities) - index)
		if priority.Rank != nil {
			rank = *priority.Rank
		}
		result = append(result, RankedPriority{PriorityDefinition: priority, Rank: rank})
	}
	slices.SortStableFunc(result, func(a, b RankedPriority) int { return cmp.Compare(b.Rank, a.Rank) })
	return result
}

// PriorityOptions resolves the configured name-to-native-option mapping.
func PriorityOptions(priorities []PriorityDefinition) (map[string]string, error) {
	defaults := map[string]string{"critical": "Urgent", "high": "High", "medium": "Medium", "low": "Low"}
	options := make(map[string]string, len(priorities))
	for _, priority := range priorities {
		option := defaults[priority.Name]
		if priority.Option != nil {
			option = *priority.Option
		}
		if option == "" {
			return nil, fault.Refusal{Reason: "Priority " + priority.Name + " requires a native option mapping"}
		}
		options[priority.Name] = option
	}
	unique := map[string]bool{}
	for _, option := range options {
		unique[option] = true
	}
	if len(unique) != len(priorities) {
		return nil, fault.Refusal{Reason: "Native priority mappings must be unique"}
	}
	return options, nil
}

// TaskPriority maps a native option back to policy; absent priority grants no exemption.
func TaskPriority(priorities []PriorityDefinition, option Optional[string]) (string, error) {
	if !option.Present {
		return "unprioritized", nil
	}
	options, err := PriorityOptions(priorities)
	if err != nil {
		return "", err
	}
	for _, priority := range priorities {
		if options[priority.Name] == option.Value {
			return priority.Name, nil
		}
	}
	return "", fault.Refusal{Reason: "Native Priority option " + option.Value + " has no configured policy"}
}

// PriorityPolicy returns configured policy only for positively mapped native values.
func PriorityPolicy(priorities []PriorityDefinition, option Optional[string]) (Optional[RankedPriority], error) {
	if !option.Present {
		return Optional[RankedPriority]{}, nil
	}
	name, err := TaskPriority(priorities, option)
	if err != nil {
		return Optional[RankedPriority]{}, err
	}
	ranked := RankedPriorities(priorities)
	index := slices.IndexFunc(ranked, func(priority RankedPriority) bool { return priority.Name == name })
	return Optional[RankedPriority]{Value: ranked[index], Present: true}, nil
}

// ValidatePriorityCatalog validates every configured native option before observation.
func ValidatePriorityCatalog(priorities []PriorityDefinition, catalog Catalog) error {
	options, err := PriorityOptions(priorities)
	if err != nil {
		return err
	}
	for _, priority := range priorities {
		if _, err := Option(catalog, options[priority.Name]); err != nil {
			return err
		}
	}
	return nil
}

// DeliveryBlocker exempts blocking priorities themselves, never unknown values.
func DeliveryBlocker(priorities []PriorityDefinition, option Optional[string], issues []PriorityIssue, fieldID string) (Optional[string], error) {
	policy, err := PriorityPolicy(priorities, option)
	if err != nil {
		return Optional[string]{}, err
	}
	if blocksDelivery(policy) {
		return Optional[string]{}, nil
	}
	var blockers []string
	for _, issue := range issues {
		if issue.State != "OPEN" {
			continue
		}
		observed, err := issuePriorityPolicy(issue, fieldID, priorities)
		if err != nil {
			return Optional[string]{}, err
		}
		if blocksDelivery(observed) {
			blockers = append(blockers, "#"+strconv.Itoa(issue.Number))
		}
	}
	if len(blockers) == 0 {
		return Optional[string]{}, nil
	}
	return Optional[string]{Value: "Delivery blocked by priority: " + strings.Join(blockers, ", "), Present: true}, nil
}

func enabled(value *bool) bool { return value != nil && *value }

func issuePriorityPolicy(issue PriorityIssue, fieldID string, priorities []PriorityDefinition) (Optional[RankedPriority], error) {
	option, err := Priority(issue, fieldID)
	if err != nil {
		return Optional[RankedPriority]{}, err
	}
	return PriorityPolicy(priorities, option)
}

func blocksDelivery(policy Optional[RankedPriority]) bool {
	return policy.Present && enabled(policy.Value.BlocksOtherDeliveries)
}
