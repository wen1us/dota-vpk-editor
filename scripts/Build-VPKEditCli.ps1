param(
    [string]$SourceArchive = "$env:USERPROFILE\VPKEdit-5.0.0.4.tar.gz",
    [string]$BuildType = "Release"
)

$ErrorActionPreference = "Stop"

$Root = Split-Path -Parent $PSScriptRoot
$VendorRoot = Join-Path $Root "vendor"
$SourceRoot = Join-Path $VendorRoot "VPKEdit-5.0.0.4"
$BuildRoot = Join-Path $VendorRoot "vpkedit-build"
$ToolRoot = Join-Path $Root "tools\vpkedit"

New-Item -ItemType Directory -Force -Path $VendorRoot, $ToolRoot | Out-Null

if (!(Test-Path $SourceRoot)) {
    if (!(Test-Path $SourceArchive)) {
        throw "Source archive not found: $SourceArchive"
    }
    tar -xzf $SourceArchive -C $VendorRoot
}

function Ensure-GitClone($Path, $Url) {
    if (Test-Path (Join-Path $Path ".git")) {
        git -C $Path pull --ff-only
    } else {
        if (Test-Path $Path) {
            Remove-Item $Path -Recurse -Force
        }
        git clone --depth 1 $Url $Path
    }
}

Ensure-GitClone (Join-Path $SourceRoot "cmake\helpers") "https://github.com/craftablescience/cmake-helpers"
Ensure-GitClone (Join-Path $SourceRoot "ext\cli\argparse") "https://github.com/p-ranav/argparse"
Ensure-GitClone (Join-Path $SourceRoot "ext\cli\indicators") "https://github.com/p-ranav/indicators"
Ensure-GitClone (Join-Path $SourceRoot "ext\gui\discord") "https://github.com/craftablescience/discord-rpc-clean"
Ensure-GitClone (Join-Path $SourceRoot "ext\shared\sourcepp") "https://github.com/craftablescience/sourcepp"

cmake -S $SourceRoot -B $BuildRoot -G "Visual Studio 17 2022" -A x64 -DVPKEDIT_BUILD_INSTALLER=OFF
cmake --build $BuildRoot --config $BuildType --target vpkeditcli

$Exe = Get-ChildItem $BuildRoot -Filter "vpkeditcli.exe" -Recurse | Where-Object {
    $_.FullName -match "\\$BuildType\\"
} | Select-Object -First 1

if (!$Exe) {
    throw "Could not find built vpkeditcli.exe under $BuildRoot"
}

Copy-Item $Exe.FullName (Join-Path $ToolRoot "vpkeditcli.exe") -Force
Write-Host "Copied vpkeditcli.exe to $ToolRoot"
