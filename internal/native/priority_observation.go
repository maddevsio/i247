package native

import "context"

// PolicyIssue combines one narrow native issue observation with its mapped policy.
type PolicyIssue struct {
	PriorityIssue
	Policy *RankedPriority `json:"policy,omitempty"`
}

// ObservePriorityPolicies supplies CI and queues with validated live policy identities.
func (client Client) ObservePriorityPolicies(ctx context.Context, repository string, priorities []PriorityDefinition) ([]PolicyIssue, error) {
	catalog, err := client.ReadCatalog(ctx, repository, nil)
	if err != nil {
		return nil, err
	}
	if err := ValidatePriorityCatalog(priorities, catalog); err != nil {
		return nil, err
	}
	issues, err := client.ReadPriorities(ctx, repository)
	if err != nil {
		return nil, err
	}
	result := make([]PolicyIssue, 0, len(issues))
	for _, issue := range issues {
		option, err := Priority(issue, catalog.Field.ID)
		if err != nil {
			return nil, err
		}
		policy, err := PriorityPolicy(priorities, option)
		if err != nil {
			return nil, err
		}
		observed := PolicyIssue{PriorityIssue: issue}
		if policy.Present {
			selected := policy.Value
			observed.Policy = &selected
		}
		result = append(result, observed)
	}
	return result, nil
}

// ObserveDeliveryBlocker reobserves priority/catalog state at the guarded delivery boundary.
func (client Client) ObserveDeliveryBlocker(ctx context.Context, repository string, number int, priorities []PriorityDefinition, observed *PriorityIssue) (Optional[string], error) {
	configured := false
	for _, priority := range priorities {
		if enabled(priority.BlocksOtherDeliveries) {
			configured = true
			break
		}
	}
	if !configured {
		return Optional[string]{}, nil
	}
	catalog, err := client.ReadCatalog(ctx, repository, nil)
	if err != nil {
		return Optional[string]{}, err
	}
	if err := ValidatePriorityCatalog(priorities, catalog); err != nil {
		return Optional[string]{}, err
	}
	if observed == nil {
		issue, err := client.ReadPriorityIssue(ctx, repository, number)
		if err != nil {
			return Optional[string]{}, err
		}
		observed = &issue
	}
	option, err := Priority(*observed, catalog.Field.ID)
	if err != nil {
		return Optional[string]{}, err
	}
	policy, err := PriorityPolicy(priorities, option)
	if err != nil {
		return Optional[string]{}, err
	}
	if policy.Present && enabled(policy.Value.BlocksOtherDeliveries) {
		return Optional[string]{}, nil
	}
	issues, err := client.ReadPriorities(ctx, repository)
	if err != nil {
		return Optional[string]{}, err
	}
	return DeliveryBlocker(priorities, option, issues, catalog.Field.ID)
}

// ObserveDeliveryAdmission returns quietly for already closed issues, preserving recovery.
func (client Client) ObserveDeliveryAdmission(ctx context.Context, repository string, number int, priorities []PriorityDefinition) (Optional[string], error) {
	issue, err := client.ReadIssue(ctx, repository, number)
	if err != nil {
		return Optional[string]{}, err
	}
	if issue.State == "CLOSED" {
		return Optional[string]{}, nil
	}
	if _, err := RequireDependencies(issue); err != nil {
		return Optional[string]{}, err
	}
	return client.ObserveDeliveryBlocker(ctx, repository, number, priorities, &issue.PriorityIssue)
}
