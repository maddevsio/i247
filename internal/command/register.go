package command

// RegisterCommands is the package-local entry consumed by build-time discovery.
func RegisterCommands(registry *Registry) error {
	return registry.Register(Descriptor{Name: "command-help", Ready: false})
}
