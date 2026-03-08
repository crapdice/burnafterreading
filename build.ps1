# Burn After Reading: Chrome Web Store Build Script
# This script packages the extension into a .zip file for submission.

$Version = (Get-Content "manifest.json" | ConvertFrom-Json).version
$ZipName = "BurnAfterReading_v$Version.zip"

write-host "Packaging Burn After Reading v$Version..." -ForegroundColor Cyan

# Files and directories to include
$Include = @(
    "background.js",
    "manifest.json",
    "options.html",
    "options.css",
    "options.js",
    "popup.html",
    "popup.css",
    "popup.js",
    "lib",
    "icons"
)

# Explicitly exclude metadata and local skills from the production zip
$Exclude = @(
    "assets",
    "skills",
    "promotional-assets",
    "ARCHITECTURE.md",
    "FEATURES.md",
    "STORE_LISTING.md",
    "PRIVACY.md",
    ".gitignore",
    ".git"
)

# Clean up old zip if it exists
if (Test-Path $ZipName) {
    Remove-Item $ZipName
}

# Create a temporary staging directory
$Staging = "dist_staging"
if (Test-Path $Staging) {
    Remove-Item -Recurse -Force $Staging
}
New-Item -ItemType Directory -Path $Staging | Out-Null

# Copy files to staging
foreach ($Item in $Include) {
    if (Test-Path $Item) {
        Copy-Item -Path $Item -Destination $Staging -Recurse
    }
}

# Zip the staging directory
Compress-Archive -Path "$Staging\*" -DestinationPath $ZipName

# Cleanup staging
Remove-Item -Recurse -Force $Staging

write-host "Successfully created $ZipName" -ForegroundColor Green
write-host "Submission Checklist:"
write-host "1. Upload $ZipName to the Chrome Developer Dashboard."
write-host "2. Update the Privacy Policy URL if hosting it externally."
write-host "3. Ensure you have high-res promo screenshots ready."
