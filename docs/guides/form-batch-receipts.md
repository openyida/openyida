# Batch form mutation receipts

The JSON result of `create-form batch` retains its existing `success`, `groups`, `stateFile` and `results` fields. The optional `mutations` array describes acknowledged writes performed by the current invocation. Each entry uses `openyida.mutation.v1` with `source: "openyida-cli"`, `status: "succeeded"`, an `eventId`, `operation`, `appType` and `formUuid`.

New forms produce `create_form`. A resume that confirms added fields, blank-shell recovery or an accepted default-view write can produce `update_form`. Inspection of an unchanged or previously completed resource does not produce a new receipt. Check-only runs do not announce writes.

An overall failed batch can still contain receipts for independently acknowledged writes. Consumers must retain the overall failure and process only validated successful resource entries. Missing receipts do not prove that no remote write occurred: follow the batch's existing recovery instructions and inspect uncertain writes before retrying.

Resource receipts are distinct within an invocation. Cloud consumers bind refresh identity to the actual reply/tool call and resource; replaying the same result must not refresh twice. Consumers that do not support this additive field can continue reading the original result fields. CLI JSON output does not itself deliver a Runtime-managed notification.

## Uncertain schema saves

When a save fails after the server assigns a form ID, the batch checks that same form before proceeding. An unavailable or incomplete schema leaves the item failed with `schemaReadbackPending: true`. The item keeps `originalErrorCode` and the latest `errorCode`. Dependent forms wait. Independent successes retain their receipts.

For `verify_pending_schemas`, run the read-only commands in `nextAction[].argv` with OpenYida. Keep the plan and state file. Once the fields are visible, rerun the unchanged plan. The batch uses `create-form resume --require-saved-schema` to verify the original fields without writing the schema. This can still configure the default view. A later read-only confirmation emits no creation receipt. If the fields conflict or remain unavailable, inspect the original form before making any repair.
