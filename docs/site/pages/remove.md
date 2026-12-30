<!-- Remove OwlGate guidance, the Orca plugin and repository reminders separately. Decide what history to keep before cleanup. -->

# Remove OwlGate

[简体中文](./remove-zh.md) · [Overview](./index.md)

Decide what you want to stop. Pausing reviews, removing an integration and deleting history have different effects. Check each affected host and repository before making changes.

## Pause new reviews

The owner can use `owlgate pause` to stop new plan and code review dispatches. A running worker can finish. `owlgate resume` allows new dispatches again. Manage any scheduled work in the external scheduler.

## Remove only the integration

1. On each host you intend to disconnect, use **Agent Setup → Remove all** or `owlgate guidance uninstall`. Check separately managed instructions before removing anything else.
2. Remove the plugin in Orca. If you installed the CLI separately, use its original installation method to remove it. Keep unmanaged binaries and symbolic links.
3. Inspect the repository’s `pre-push` configuration. Remove only the OwlGate entry, preserving other hooks. Check required statuses with the repository owner before retiring any reporting path.
4. Keep review history by default. Deleting local records is a separate, irreversible decision. Confirm ownership and backup needs before any deletion.

Check that other hooks still work and that you can access any history you kept. [Detailed cleanup guidance](https://github.com/matrix7095/owlgate/blob/main/docs/guide/usage.md#uninstalling--cleaning-up) · [Set up again](./setup.md)
