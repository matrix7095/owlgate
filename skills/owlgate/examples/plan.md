# Keep host panels separate

## Original request

> After I switch hosts, keep showing the selected host's data. Do not add a setting.

Source: example owner request. Replace this with the actual shareable request and record the default-branch commit used for scope, if available.

## Non-goals

No cache administration screen, new settings, persistent cache service or access changes.

## Problem

Two hosts can open the same project path. A cache keyed by path alone can show another host's panel. An in-flight reply from the previous host can also arrive after a switch.

## Proposed change

Use the existing host-aware key helper on both cache reads and writes. Before displaying a reply, check that the requested host and project still match the active selection. Leave stored user settings and access rules unchanged.

## Verification

1. Open the same path on two hosts with different panel data. Each should show its own data.
2. Switch from host A to B, then deliver A's delayed reply. B should remain visible.
3. Reopen the original path on A. Its own cache entry should still be available.
