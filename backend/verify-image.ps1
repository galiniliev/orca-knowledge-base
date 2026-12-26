$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
Add-Type -TypeDefinition 'using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;
public static class KnowledgePath {
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern SafeFileHandle CreateFile(string path, uint access, uint share,
    System.IntPtr security, uint disposition, uint flags, System.IntPtr template);
}'
$path = $env:KNOWLEDGE_IMAGE
$locks = New-Object System.Collections.Stack
function Lock-Path($path) {
  $current = [IO.Path]::GetPathRoot($path)
  foreach ($part in $path.Substring($current.Length).Split('\')) {
    $current = [IO.Path]::Combine($current, $part)
    # GENERIC_READ, FILE_SHARE_READ, OPEN_EXISTING, BACKUP_SEMANTICS | OPEN_REPARSE_POINT
    $handle = [KnowledgePath]::CreateFile($current,2147483648,1,[IntPtr]::Zero,3,0x2200000,[IntPtr]::Zero)
    if ($handle.IsInvalid) { throw "Cannot stabilize native path: $([Runtime.InteropServices.Marshal]::GetLastWin32Error())" }
    $locks.Push($handle)
    if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked native path' }
  }
}
function Confirm-Image($path, $name, $pe32) {
  $sig = Get-AuthenticodeSignature -LiteralPath $path
  if ($sig.Status -ne 'Valid' -or $sig.SignatureType -ne 'Authenticode' -or
      $sig.SignerCertificate.Subject -cne 'CN=SignPath Foundation, O=SignPath Foundation, L=Lewes, S=Delaware, C=US') { throw 'Untrusted embedded signature' }
  # One embedded PKCS#7 entry, one signer, no nested signatures. Windows checks
  # the image digest; SignedCms exposes that same signature's signed attributes.
  $bytes = [IO.File]::ReadAllBytes($path)
  $pe = [BitConverter]::ToUInt32($bytes,60)
  $directory = 168
  $magic = 0x20b
  if ($pe32) { $directory = 152; $magic = 0x10b }
  if ([BitConverter]::ToUInt16($bytes,$pe+24) -ne $magic) { throw 'Unexpected PE format' }
  $offset = [BitConverter]::ToUInt32($bytes,$pe+$directory)
  $size = [BitConverter]::ToUInt32($bytes,$pe+$directory+4)
  if ($offset + $size -ne $bytes.Length -or $size -lt 9 -or
      [BitConverter]::ToUInt32($bytes,$offset) -ne $size -or
      [BitConverter]::ToUInt32($bytes,$offset+4) -ne 0x20200) { throw 'Unexpected certificate table' }
  $cms = New-Object Security.Cryptography.Pkcs.SignedCms
  $cms.Decode([byte[]]$bytes[($offset+8)..($bytes.Length-1)])
  $cms.CheckSignature($true)
  if ($pe32) {
    # Additional content binding, not a replacement for Windows trust or SignedCms.
    # Require the signed SHA256 to cover every byte through the 7z overlay, except
    # PE checksum and security-directory entry. Reject any other indirect-data form.
    $hash = [Security.Cryptography.SHA256]::Create()
    try {
      [void]$hash.TransformBlock($bytes,0,($pe+88),$null,0)
      [void]$hash.TransformBlock($bytes,($pe+92),60,$null,0)
      [void]$hash.TransformBlock($bytes,($pe+160),($offset-$pe-160),$null,0)
      [void]$hash.TransformFinalBlock([byte[]]@(),0,0)
      $prefix = '30-4C-30-17-06-0A-2B-06-01-04-01-82-37-02-01-0F-30-09-03-01-00-A0-04-A2-02-80-00-30-31-30-0D-06-09-60-86-48-01-65-03-04-02-01-05-00-04-20-'
      if ($cms.ContentInfo.ContentType.Value -ne '1.3.6.1.4.1.311.2.1.4' -or
          [BitConverter]::ToString($cms.ContentInfo.Content) -cne ($prefix + [BitConverter]::ToString($hash.Hash))) { throw 'Unbound installer overlay' }
    } finally { $hash.Dispose() }
  }
  $signer = $cms.SignerInfos[0]
  if ($cms.SignerInfos.Count -ne 1 -or $signer.Certificate.Thumbprint -ne $sig.SignerCertificate.Thumbprint -or
      @($signer.UnsignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.2.4.1' }).Count) { throw 'Ambiguous signer' }
  $identity = @($signer.SignedAttributes | Where-Object { $_.Oid.Value -eq '1.3.6.1.4.1.311.2.1.12' })
  if ($identity.Count -ne 1 -or $identity[0].Values.Count -ne 1) { throw 'Missing signed identity' }
  # Exact DER SpcSpOpusInfo: BMP program name and IA5 project URL.
  $program = [Text.Encoding]::BigEndianUnicode.GetBytes("$name by github.com/stablyai/orca.git")
  $length = $program.Length + 44
  $header = [byte[]](0x30, $length)
  if ($length -ge 128) { $header = [byte[]](0x30,0x81,$length) }
  $expected = $header + [byte[]](0xa0,($program.Length+2),0x80,$program.Length) + $program +
    [byte[]](0xa1,0x26,0x80,0x24) + [Text.Encoding]::ASCII.GetBytes('https://github.com/stablyai/orca.git')
  if ([Convert]::ToBase64String($identity[0].Values[0].RawData) -cne [Convert]::ToBase64String($expected)) { throw 'Wrong signed module or project' }
  if ($name -ne 'orca_windows_security.node' -and [Diagnostics.FileVersionInfo]::GetVersionInfo($path).ProductName -cne 'Orca') { throw 'Wrong product' }
}
function Confirm-Acl($file, $directory) {
  $acl = Get-Acl -LiteralPath $file
  $allowed = @('S-1-5-18','S-1-5-32-544',[Security.Principal.WindowsIdentity]::GetCurrent().User.Value)
  if (($directory -and !$acl.AreAccessRulesProtected) -or $acl.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $allowed) { throw 'Unsafe release owner or inheritance' }
  $rules = $acl.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])
  if (!$rules.Count) { throw 'Missing release ACL' }
  foreach ($rule in $rules) {
    if ($rule.AccessControlType -eq 'Allow' -and $rule.IdentityReference.Value -notin $allowed) { throw 'Unsafe release ACL' }
  }
}
try {
  $release = ConvertFrom-Json -InputObject $env:KNOWLEDGE_RELEASE
  Lock-Path $path
  Confirm-Image $path 'orca_windows_security.node' $false
  if ($release) {
    foreach ($item in @($release.hostPath,$release.manifest,$release.asar,$release.installer,$release.receipt)) { Lock-Path $item }
    $dir = [IO.Path]::GetDirectoryName($release.receipt)
    Confirm-Acl $dir $true
    Confirm-Acl $release.receipt $false
    Confirm-Image $release.installer 'orca-windows-setup.exe' $true
    Confirm-Image $release.hostPath 'Orca.exe' $false
    # Serialize the floor read/check/atomic rename, even across processes. A crash releases the handle.
    # Keep the receipt directory read-locked. Atomic rename needs a writable
    # destination directory; this private child inherits only its protected ACL.
    $dir = [IO.Path]::GetDirectoryName($release.floor)
    [void][IO.Directory]::CreateDirectory($dir)
    $d = [KnowledgePath]::CreateFile($dir,2147483648,3,[IntPtr]::Zero,3,0x2200000,[IntPtr]::Zero)
    if ($d.IsInvalid) { throw 'Cannot stabilize release state' }
    $locks.Push($d)
    if ([IO.File]::GetAttributes($dir) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked state directory' }
    Confirm-Acl $dir $false
    $gate = [IO.Path]::Combine($dir,'release.lock')
    $timer = [Diagnostics.Stopwatch]::StartNew()
    while ($true) {
      $h = [KnowledgePath]::CreateFile($gate,2147483648,0,[IntPtr]::Zero,4,0x200000,[IntPtr]::Zero)
      if (!$h.IsInvalid) { $locks.Push($h); break }
      if ([Runtime.InteropServices.Marshal]::GetLastWin32Error() -ne 32 -or $timer.ElapsedMilliseconds -gt 20000) { throw 'Release lock unavailable' }
      Start-Sleep -Milliseconds 100
    }
    if ([IO.File]::GetAttributes($gate) -band [IO.FileAttributes]::ReparsePoint) { throw 'Linked release lock' }
    if (Test-Path -LiteralPath $release.floor) { Confirm-Acl $release.floor $false }
  }
  [Console]::Out.WriteLine('verified')
  [void][Console]::In.ReadLine()
} finally {
  while ($locks.Count) { $locks.Pop().Dispose() }
}
