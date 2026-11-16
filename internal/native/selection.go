package native

const (
	referenceSelection = "id number url state"
	pageSelection      = "pageInfo { hasNextPage endCursor }"
)

// ValueSelection is shared by native observations and board snapshot composition.
const ValueSelection = "__typename ... on IssueFieldSingleSelectValue { optionId value field { ... on IssueFieldSingleSelect { id name } } }"

// IssueSelection bounds the initial collections; CompleteIssue follows continuations.
const IssueSelection = referenceSelection + " parent { " + referenceSelection + " } issueType { id name } " +
	"blockedBy(first:5) { nodes { " + referenceSelection + " } " + pageSelection + " } " +
	"blocking(first:5) { nodes { " + referenceSelection + " } " + pageSelection + " } " +
	"subIssues(first:5) { nodes { " + referenceSelection + " } " + pageSelection + " } " +
	"issueFieldValues(first:5) { nodes { " + ValueSelection + " } " + pageSelection + " }"

// CatalogSelection is reusable in a board snapshot without redundant native reads.
const CatalogSelection = "organization(login:$owner){issueFields(first:10){nodes{__typename ... on IssueFieldSingleSelect{id name options{id name}}} pageInfo{hasNextPage endCursor}} issueTypes(first:10){nodes{id name isEnabled} pageInfo{hasNextPage endCursor}}}"

const (
	prioritySelection  = "id number url state issueFieldValues(first:5){nodes{" + ValueSelection + "} pageInfo{hasNextPage endCursor}}"
	rateLimitSelection = "rateLimit{cost remaining resetAt}"
)
