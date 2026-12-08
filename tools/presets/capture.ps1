# Preset capture: saves a picture of the Roblox client at each maximized window size, for one game state.
# No clicks, no keys, no mouse moves, no focus change (SWP_NOACTIVATE). The window goes on top while it captures,
# then it goes back as it was, also on error.
# Run only with the user's go-ahead: it resizes the live Roblox window.
#   -Offsets   read only. Maximize Roblox first. Prints monitor height minus client height. Put that number in reference.json.
#   -State     the game state on screen: inventory, buffsOpen, buffsClosed, menu, inGame.
param(
    [ValidateSet("inventory", "buffsOpen", "buffsClosed", "menu", "inGame")][string]$State,
    [switch]$Offsets,
    [string]$Out = "$PSScriptRoot\shots"
)

if (!$Offsets -and !$State) { Write-Output "Give -State <name>, or -Offsets"; exit 1 }

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System; using System.Runtime.InteropServices;
public class R {
  [StructLayout(LayoutKind.Sequential)] public struct RECT { public int L, T, Rt, B; }
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X, Y; }
  [StructLayout(LayoutKind.Sequential)] public struct WP { public int len, flags, show; public POINT min, max; public RECT normal; }
  [DllImport("user32.dll")] public static extern bool GetClientRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool ClientToScreen(IntPtr h, ref POINT p);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint f);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool GetWindowPlacement(IntPtr h, ref WP p);
  [DllImport("user32.dll")] public static extern bool SetWindowPlacement(IntPtr h, ref WP p);
}
"@

$p = Get-Process RobloxPlayerBeta -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
if (!$p) { Write-Output "Roblox is not running"; exit 1 }
$h = $p.MainWindowHandle

function Client() {
    $c = New-Object R+RECT; [R]::GetClientRect($h, [ref]$c) | Out-Null
    $pt = New-Object R+POINT; [R]::ClientToScreen($h, [ref]$pt) | Out-Null
    [pscustomobject]@{ x = $pt.X; y = $pt.Y; w = $c.Rt; h = $c.B }
}

$wp = New-Object R+WP; $wp.len = [Runtime.InteropServices.Marshal]::SizeOf($wp); [R]::GetWindowPlacement($h, [ref]$wp) | Out-Null
$c0 = Client

if ($Offsets) {
    if ($wp.show -ne 3) { Write-Output "Maximize Roblox first (show state is $($wp.show), not 3)"; exit 1 }
    $screen = [Windows.Forms.Screen]::FromHandle($h).Bounds
    Write-Output ("monitor {0}x{1}, client {2}x{3}, offset {4}" -f $screen.Width, $screen.Height, $c0.w, $c0.h, ($screen.Height - $c0.h))
    exit 0
}

$ref = Get-Content "$PSScriptRoot\reference.json" -Raw | ConvertFrom-Json
$offset = [int]$ref.offset
$monitors = "1280x720", "1280x800", "1366x768", "1440x900", "1600x900", "1680x1050", "1920x1080"

$dir = Join-Path $Out $State
New-Item -ItemType Directory -Force $dir | Out-Null
$TOPMOST = [IntPtr]::new(-1); $NOTOPMOST = [IntPtr]::new(-2)
$NOACT = 0x0010
function Shot() {
    $c = Client
    $bmp = New-Object Drawing.Bitmap $c.w, $c.h
    $g = [Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($c.x, $c.y, 0, 0, (New-Object Drawing.Size $c.w, $c.h)); $g.Dispose()
    $file = Join-Path $dir ("{0}x{1}.png" -f $c.w, $c.h)
    $bmp.Save($file, [Drawing.Imaging.ImageFormat]::Png); $bmp.Dispose()
    return $file
}
try {
    # As it is now, on top but not focused. This is the maximized size of the current monitor.
    [R]::SetWindowPos($h, $TOPMOST, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor $NOACT) | Out-Null
    Start-Sleep -Milliseconds 800
    Write-Output ("as is {0}x{1} -> {2}" -f $c0.w, $c0.h, (Shot))
    foreach ($m in $monitors) {
        $mw, $mh = $m.Split("x") | ForEach-Object { [int]$_ }
        $tw = $mw; $th = $mh - $offset
        if ($tw -eq $c0.w -and $th -eq $c0.h) { continue }
        [R]::ShowWindow($h, 4) | Out-Null  # SW_SHOWNOACTIVATE: restore from maximized without focus
        Start-Sleep -Milliseconds 300
        # Two passes: the frame size is the difference between the window and its client area
        for ($i = 0; $i -lt 2; $i++) {
            $wr = New-Object R+RECT; [R]::GetWindowRect($h, [ref]$wr) | Out-Null
            $c = Client
            $fw = ($wr.Rt - $wr.L) - $c.w; $fh = ($wr.B - $wr.T) - $c.h
            [R]::SetWindowPos($h, $TOPMOST, 0, 0, $tw + $fw, $th + $fh, $NOACT) | Out-Null
            Start-Sleep -Milliseconds 400
        }
        Start-Sleep -Milliseconds 2500   # let the game lay out its UI again
        $c = Client
        if ($c.w -ne $tw -or $c.h -ne $th) { Write-Output ("warning: asked {0}x{1}, got {2}x{3}" -f $tw, $th, $c.w, $c.h) }
        Write-Output ("asked {0}x{1} -> {2}" -f $tw, $th, (Shot))
    }
} finally {
    [R]::SetWindowPos($h, $NOTOPMOST, 0, 0, 0, 0, 0x0001 -bor 0x0002 -bor $NOACT) | Out-Null
    [R]::SetWindowPlacement($h, [ref]$wp) | Out-Null
    $c = Client
    Write-Output ("restored: client {0}x{1}" -f $c.w, $c.h)
}
