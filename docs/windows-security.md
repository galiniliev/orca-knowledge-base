# Windows security support

## Trusted installation, not an arbitrary native module

Run `node backend/configure-windows.mjs ABSOLUTE_ORCA_INSTALLATION` on Windows.
The installation must be local and canonical (no junction/symlink redirection),
contain Orca.exe with a valid Authenticode signature from the explicitly accepted
SignPath Foundation publisher, and contain the private, win32
`@orca/windows-security` package. Setup checks the signature with the system
Windows PowerShell executable and system security module, without changing
execution policy, certificate verification, ACL policy or account identity.

Setup writes `%LOCALAPPDATA%\galiniliev.knowledge\windows-security.json`, outside
Orca's integrity-checked plugin directory. Run setup as the same Windows user
who runs Orca and the MCP server. Setup records the installation, architecture, package version, signer attestation,
and SHA-256 values of Orca.exe and package.json. It never uses
credential APIs, copies tokens or grants, downloads native code, copies binaries
into the package, or trusts NODE_PATH/process.resourcesPath overrides. Only the
operator-approved native binary at the fixed installed-package relative path can
load. The receipt directory has a protected DACL allowing only the current user,
SYSTEM and Administrators. An existing receipt is backed up before replacement.

## Release qualification at startup

The protected v1 receipt selects the installation and architecture. Its historical
hashes and version do not authorize updates. Setup stages a receipt and invokes
the same guard before replacement. Normal startup never rewrites the receipt.

For `Programs\orca` the required evidence is `orca-updater\installer.exe` under
the same local parent. Both `Orca.exe` and `orca-windows-setup.exe` must have
product name Orca and the exact publisher and signed project attributes below.
The floor starts at **1.4.323**. We consume the installer PE32 fixed product
version in its unique `.rsrc` version record (zero fourth component), not the
standalone host version, cache filename or a manifest claim.

Do not infer overlay coverage merely from Valid: Microsoft's PE-format discussion
warns about data past the final section. In addition to Windows trust and SignedCms
verification the signed SHA-256 indirect data must equal a digest of the entire
installer up to its terminal certificate table, excluding only the checksum and
security-directory entry. Contiguous section bounds keep both the version and
single bounded 7z overlay inside that digest. Unsupported encodings fail closed.

For first use or a strictly higher version, system `tar.exe` lists and streams
four regular members from only the signed archive slice in a private temporary
file. No installer execution or extraction of member paths. Full hashes must match
installed `Orca.exe`, `resources/app.asar`, the native addon and its package
manifest. This proves release membership, not build/test attestation. Missing or
partially staged updates require a complete signed set at or above the floor.

`releases/accepted-release.json` is flushed then atomically renamed under an
exclusive `release.lock` handle spanning read, comparison and advancement. A crash
releases the handle. The qualified floor persists even on subsequent load failure.
Equal versions reauthenticate all three images and compare all five hashes with
the protected qualification rather than decompress again. Running processes
rehash changed identities and refuse to mix releases. No scheduler is involved.

The trusted Windows user, SYSTEM and administrators can remove or restore state;
this is **not** externally anchored rollback resistance. Never roll the floor back
with a launcher. Verify updates with read-only status, search and a bounded read
of a match. Run `node test/windows-release.mjs`, `node test/windows-image.mjs` and
`node test/windows-security.mjs` on the supported installed layout.

Both setup and normal loading use the same guard. System Windows PowerShell
requires a Valid embedded Authenticode signature from the existing SignPath
Foundation publisher. SignedCms checks that single embedded signer and its exact
signed SpcSpOpusInfo (1.3.6.1.4.1.311.2.1.12): orca_windows_security.node by
github.com/stablyai/orca.git and https://github.com/stablyai/orca.git. The
filename, package version and host signature alone are not authentication.
Multiple/nested signatures or different signed metadata require review. This
image policy by itself authenticates origin, not freshness.

Windows checks the PE image digest, not every container byte. See Microsoft
Learn, [Understanding executable file signing](https://learn.microsoft.com/en-us/windows/win32/secbp/understanding-pe-signatures)
and [PE format](https://learn.microsoft.com/en-us/windows/win32/debug/pe-format).
The checksum and certificate directory entry are excluded; the certificate table
is file data, not a mapped code section. The guard bounds it at EOF and uses the
Windows verifier and cryptographically checked attributes, not padding or the
checksum, for policy. Node loads a normal PE by absolute path, not a custom image
mapper. Neither the Knowledge loader nor the reviewed addon source uses those
fields for configuration. A checksum-only change can remain valid; do not rely
on a particular Windows padding policy or claim detection of all byte changes.

The verifier holds [CreateFileW](https://learn.microsoft.com/en-us/windows/win32/api/fileapi/nf-fileapi-createfilew)
read handles with no write/delete sharing from the first directory below the
local drive root down through the actual file. It opens reparse points themselves
and rejects them. A private pipe keeps the handles through synchronous require;
the caller rechecks canonical identity under the locks and waits for release.
Only the separate private state directory allows writes while denying replacement. A missing verifier, blocked Add-Type,
timeout, signature failure or broken handshake fails closed. This assumes trusted
OS, drive mapping, operator account, Node/PowerShell processes and installation
ACLs. It cannot defend against code already controlling the process or killing
the verifier during load. On Windows run node test/windows-image.mjs with an
optional Orca installation path. The race fixture uses inert bytes and the real
locking portion only; no installed binary is changed.
No automatic fallback to an unsigned/unreviewed package exists. The native interface
retains per-path serialization of asynchronous ACL writes.

All supported entries (panel worker, import and MCP) use stock-store. On Windows
stock-store verifies native availability before touching storage, protects a new
registry directory before a database is created, and verifies its private DACL and
existing registry files before and after each operation. Reads never silently
repair an insecure ACL. Owner configure can protect the selected registry directory;
it does not grant another bot access. The inherited durable writer now uses this
same fail-closed loader, rather than silently proceeding after an addon warning.

## Stable acquisition without relaxed integrity

The observed Windows failure was a ctime-only transition between pre-open lstat
and fstat on a newly written file whose bytes matched. This does not identify which
OS/filter component changed metadata. Treat this as unstable acquisition, not as
a successful unchanged read. We retain all six stamp fields, root/path
checks, regular/single-link restrictions and post-read comparisons.

Only an unpinned Windows pre-read observation with a ctime-only mismatch may be
restarted, at most twice. No bytes have been yielded at this point. Each new attempt
revalidates paths, root identity, original non-ctime metadata and limits; acceptance
still requires an exact complete lstat/fstat match. Explicit expectedVersion reads,
changes of identity/size/mtime/link count, and any change after reading starts are
never retried. No sleeps, timestamp tolerances or ignored metadata fields are used.
knowledgeFileVersion and partition scanning acquire the same stable full stamp,
so before/after scan comparisons remain exact rather than blessing a stale stamp.

The file-reader source is compiled separately by `backend/build-runtime.mjs` and
loaded by the checked-in engine bundle; the full historical-integration build uses
the same external runtime/native modules. The targeted runtime build needs only
Node, not the historical Orca contracts. Keep source and generated runtime together.
The rest of the full engine build still needs the integration source described in
the root README; a targeted runtime check is not a claim that full build ran.

## Read-only corpus setup

Do not create a manifest inside an existing corpus just to satisfy file mode. If a
repository has no vault.json, use the documented operator import into a new,
separate managed folder with saves disabled. Preserve that folder's original
registry/journal alongside it. An explicit bot-scoped connection from another
registry can then use the documented browse-only `--read-files VAULT_UUID` grant.
This preserves the original checkout and uses a real package-created manifest.
Import is a snapshot, not sync; unsupported/oversized source files must be reported.

Back up existing target configuration before supported changes. Register only the
bot-owned command, never a shared host MCP entry. A successful direct protocol test
must include actual corpus status, search and a bounded matched-file read, plus the
exact four read-only tools and negative scope/write tests. A running process or
successful initialization alone is not proof of a corpus connection, nor is bot
configuration proof that a pre-existing chat has reloaded the tools.
