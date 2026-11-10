.PHONY: help check

help:
	@printf '%s\n' 'project-24-7 development commands' '  make help   Show commands' '  make check  Required quality gate (implementation pending)'

check:
	@printf '%s\n' 'Quality tooling is not implemented; this prototype is not accepted.' >&2
	@exit 1
