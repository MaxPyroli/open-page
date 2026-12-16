# Reconstruit les paquets Microsoft Store d'Open Page (ARM64 + x64) et le .msixbundle.
#
#   .\store\build-packages.ps1              # compile (release) puis empaquette
#   .\store\build-packages.ps1 -SkipBuild   # empaquette les .exe deja compiles
#
# Prerequis : Rust (cibles aarch64 et x86_64 msvc), Node, Windows SDK (makeappx, makepri).
# Les paquets ne sont pas signes : le Store les signe lui-meme a la publication.
param([switch]$SkipBuild)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root

$sdk = Get-ChildItem "C:\Program Files (x86)\Windows Kits\10\bin" -Directory |
  Where-Object { Test-Path "$($_.FullName)\x64\makeappx.exe" } |
  Sort-Object Name -Descending | Select-Object -First 1
if (-not $sdk) { throw "makeappx.exe introuvable (installer le SDK Windows)." }
$makeappx = "$($sdk.FullName)\x64\makeappx.exe"
$makepri = "$($sdk.FullName)\x64\makepri.exe"

# Le Store refuse une version qui commence par 0 : 0.3.0 devient 1.3.0.0 (le 4e chiffre reste 0).
$app = [version](Get-Content package.json -Raw | ConvertFrom-Json).version
$major = if ($app.Major -eq 0) { 1 } else { $app.Major + 1 }
$version = "$major.$($app.Minor).$($app.Build).0"

$out = "$root\store\packages"
$work = "$root\store\build"
Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue
New-Item -ItemType Directory -Force $out, "$work\bundle" | Out-Null

$env:VITE_STORE = "1"
try {
  foreach ($t in @(
    @{ Arch = "arm64"; Target = "aarch64-pc-windows-msvc" },
    @{ Arch = "x64"; Target = "x86_64-pc-windows-msvc" })) {
    if (-not $SkipBuild) {
      Write-Host "== Compilation $($t.Arch)"
      & npx.cmd tauri build --no-bundle --target $t.Target
      if ($LASTEXITCODE -ne 0) { throw "La compilation $($t.Arch) a echoue." }
    }
    $dir = "$work\$($t.Arch)"
    New-Item -ItemType Directory $dir | Out-Null
    Copy-Item store\msix\Assets $dir -Recurse
    Copy-Item "src-tauri\target\$($t.Target)\release\open-page.exe" $dir
    (Get-Content store\msix\AppxManifest.xml -Raw -Encoding UTF8).Replace("__VERSION__", $version).Replace("__ARCH__", $t.Arch) |
      Out-File "$dir\AppxManifest.xml" -Encoding utf8

    # Index des ressources : sans lui, les icones « sans plaque » sont ignorees.
    & $makepri createconfig /cf "$work\priconfig.xml" /dq fr-FR /o | Out-Null
    & $makepri new /pr $dir /cf "$work\priconfig.xml" /mn "$dir\AppxManifest.xml" /of "$dir\resources.pri" /o | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "makepri $($t.Arch) a echoue." }

    $pkg = "$out\OpenPage_${version}_$($t.Arch).msix"
    & $makeappx pack /d $dir /p $pkg /o | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "makeappx pack $($t.Arch) a echoue." }
    Copy-Item $pkg "$work\bundle"
  }
} finally {
  Remove-Item Env:VITE_STORE -ErrorAction SilentlyContinue
}

$bundle = "$out\OpenPage_$version.msixbundle"
& $makeappx bundle /d "$work\bundle" /p $bundle /bv $version /o | Out-Null
if ($LASTEXITCODE -ne 0) { throw "makeappx bundle a echoue." }

Get-ChildItem $out | Select-Object Name, @{ n = "Mo"; e = { [math]::Round($_.Length / 1MB, 1) } }
