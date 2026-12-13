# Findings and disposition

- The prepared transports must lose their imports of server assembly before the move. Move the shared wire protocol, descriptor channel and drain with their consumers.
- Keep settlement and its move primitives in storage. Relocate only the state migration command and the host ACL implementation from those call paths. Verify read-only peeks and protected publication separately.
- The old migration command name is occupied. The state command gets a distinct destination.
- The R3 exception ends when this pull request merges. Verify move and rewrite separately. Keep the old paths until all removal conditions hold separately.
- Retain the time, version and edit-history semantics. Preserve existing startup, package and platform evidence.
- The profiles cannot move: their windows come from the tool registrations. Resolve the choice below the entries and expand the windows where the surface is evaluated. Supplying the resolved surface through the server assembly would load the server at selection and extend a conditional pair.

## Verdict

Ready for implementation: no. The merged preparation and fresh plan check are outstanding.
