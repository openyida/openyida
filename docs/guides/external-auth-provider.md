# Embedding a runtime authentication provider

A wrapper CLI can register one process-local authentication provider before loading the OpenYida command entry. The provider owns credential acquisition and lifetime; OpenYida consumes a verified user context and fresh request headers.

```js
const { registerAuthProvider } = require('openyida/lib/auth/auth-provider');

registerAuthProvider({
  id: 'example-runtime',
  cliEntry: __filename,
  async prepare({ command }) {
    // Return null for local-only commands that do not need an identity.
    // Verify the user with your service before returning this context.
    return {
      base_url: 'https://service.example',
      user_id: 'verified-user',
      corp_id: 'verified-organization',
    };
  },
  async getHeaders({ url, method }) {
    // Generate authentication material for this exact request.
    return { Authorization: await runtimeCredentialFor(url, method) };
  },
});

require('openyida/bin/yida');
```

`prepare` receives only the command name after environment arguments have been resolved. The name may be undefined on a programmatic refresh. OpenYida keeps command arguments and checks user and organization constraints internally. Help, version and command discovery do not call the provider. A wrapper should keep local commands such as copying templates offline by returning null. OpenYida keeps only the documented user, organization and identity fields in memory and discards access and refresh tokens from the context.

For `batch` and `create-form batch`, set `cliEntry` to the wrapper that registers the provider. Each child must register a provider before running. For authenticated commands the child must independently verify the same user, organization and normalized service URL, including the base path. A missing provider or a mismatch stops the child before it can use local credentials or send a business request.

`create-form batch --check` and its `create-form validate-fields` children run offline without calling `prepare`. The wrapper must still register the provider. For writes, the parent verifies its identity before starting any child. Each `--concurrency` option requires an integer from 1 to 4. A later value cannot override an invalid one.

`getHeaders` receives the final request URL and HTTP method for each request. OpenYida restricts authentication to the prepared service origin and rejects URLs containing credentials. HTTPS is required except for HTTP loopback used in local tests. Headers cannot override transport framing, Cookie, Origin or Referer. Redirects are not followed with credentials.

`login` returns the prepared external context. `auth refresh` explicitly prepares it again. Runtime-owned logout, profile selection, organization switching and public-package updates are rejected instead of modifying a local OAuth session. Authentication rejection does not refresh another profile or replay a request with another identity. Managed task grants cannot be replaced by this adapter.

## Shared skills

Distribute the matching public `yida-skills` tree unchanged. The standalone global CLI installs skills for the user. Installing the CLI as a dependency skips user-level setup, and external mode rejects `copy -skills`. Plain `copy` can still initialize the project workspace.

The host provisions the wrapper before starting a task. The CLI verifies identity for `agent-capabilities --summary-json` and reports the usual `login.status=ok` and `login.can_auto_use=true` on success. Each business command independently verifies its identity. Skills need no extra login step or provider detection. The diagnostic command `openyida login --check-only --json` remains available.

On provider failure the CLI exits with an error, `retryable=false` and `nextAction=stop_and_request_runtime_auth`. The host must resolve the problem before continuing. If the executable itself is missing, the host must restore it before invoking any skills.
