# The launcher's only input is a literal local filename, never a command.
param([switch] $Headless)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetDirectoryName($PSScriptRoot)
$title = 'Face Maker · 柔化肤色精修'
$reason = '请检查项目文件是否完整，磁盘是否有足够可用空间。'
$window = $null
$sourceStream = $null
$runtimeLock = $null
$scriptLock = $null
$expressionLock = $null
$textureLock = $null
$surfaceLock = $null
$toneLock = $null
$child = $null
$started = $false

function Test-LocalPath([string] $File) {
    if ([string]::IsNullOrWhiteSpace($File) -or $File -match '(^|[\\/])\.{1,2}([\\/]|$)' -or $File -match '[ .]([\\/]|$)') { return $false }
    if ($File -notmatch '^[a-z]:[\\/]' -or $File.Substring(2).Contains(':')) { return $false }
    if ($File -match '[\x00-\x1f"<>|?*]' -or $File -match '(^|[\\/])(CON|AUX|NUL|PRN|COM[0-9]|LPT[0-9])([ .]|$)') { return $false }
    $path = [IO.Path]::GetFullPath($File)
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($path))
    if ($drive.DriveType -notin @('Fixed','Removable')) { return $false }
    $current = $drive.Name
    foreach ($piece in $path.Substring(3).Split('\')) {
        if (!$piece) { continue }
        $current = [IO.Path]::Combine($current,$piece)
        if ([IO.File]::GetAttributes($current) -band [IO.FileAttributes]::ReparsePoint) { return $false }
    }
    return $true
}
function New-LocalDirectory([string] $Parent,[string] $Leaf) {
    if (!(Test-LocalPath $Parent)) { throw 'Parent' }
    $path = [IO.Path]::Combine($Parent,$Leaf)
    [void][IO.Directory]::CreateDirectory($path)
    if (!(Test-LocalPath $path)) { throw 'Location' }
    return $path
}

try {
    if (!$Headless) {
        Add-Type -AssemblyName System.Windows.Forms
        [Windows.Forms.Application]::EnableVisualStyles()
    }
    $source = $env:FM_TEXTURE_INPUT
    $reason = '一次请选取工作台导出的一件 .fmrender 或 .fmexpr 文件。'
    if ($env:FM_TEXTURE_EXTRA) { throw 'Multiple' }
    if (!$source -and !$Headless) {
        $dialog = [Windows.Forms.OpenFileDialog]::new()
        $dialog.Title = '选取工作台下载的精修数据或可编辑工程数据'
        $dialog.Filter = '工作台导出文件 (*.fmrender, *.fmexpr)|*.fmrender;*.fmexpr|静态精修 (*.fmrender)|*.fmrender|可编辑工程 (*.fmexpr)|*.fmexpr'
        $dialog.AddExtension = $false
        $dialog.DereferenceLinks = $false
        $dialog.RestoreDirectory = $true
        if ($dialog.ShowDialog() -ne 'OK') { exit 0 }
        $source = $dialog.FileName
        $dialog.Dispose()
    }
    if (!$source) { throw 'Missing' }
    $reason = '请选择本地磁盘的 .fmrender 或 .fmexpr，不支持快捷方式或网络位置。'
    if (!(Test-LocalPath $source)) { throw 'Input' }
    switch ([IO.Path]::GetExtension($source)) {
        '.fmrender' {
            $format = 'FMREND01'
            $minimum = 7343972
            $limit = 56MB
            $products = @('Portrait.blend','Portrait.png')
            $outputName = '柔化静态成品'
            $count = 1
        }
        '.fmexpr' {
            $format = 'FMEXPR01'
            $minimum = 14688176
            $limit = 160MB
            $products = @('Expressions.blend','Current.png')
            $outputName = '柔化表情成品'
            $count = 2
        }
        default { throw 'Extension' }
    }
    $sourceStream = [IO.File]::Open($source,'Open','Read','Read')
    $reason = '数据不完整、版本不符或超出大小限制。请从工作台重新导出。'
    if ($sourceStream.Length -lt $minimum -or $sourceStream.Length -gt $limit) { throw 'Size' }
    $magic = [byte[]]::new(8)
    if ($sourceStream.Read($magic,0,8) -ne 8 -or [Text.Encoding]::ASCII.GetString($magic) -cne $format) { throw 'Format' }
    $sourceStream.Position = 0

    $reason = '便携版 Blender 或柔化肤色精修脚本与已核验版本不符，请检查项目完整性。'
    $exe = Join-Path $root '.runtime\blender-4.5.18-windows-x64\blender.exe'
    $scriptFile = Join-Path $PSScriptRoot 'cycles.py'
    $expr = Join-Path $PSScriptRoot 'expression.py'
    $entry = Join-Path $PSScriptRoot 'soft.py'
    $layer = Join-Path $PSScriptRoot 'surface.py'
    $tone = Join-Path $PSScriptRoot 'tone.py'
    if (!(Test-LocalPath $tone)) { throw 'Tone' }
    $toneLock = [IO.File]::Open($tone,'Open','Read','Read')
    if ((Get-FileHash -InputStream $toneLock -Algorithm SHA256).Hash -ne '880E963CFBFED8D22AF7E096C2E2DE23C89607397627A8DB83F2B37BE383932B') { throw 'Tone' }
    if (!(Test-LocalPath $layer) -or !(Test-LocalPath $expr) -or !(Test-LocalPath $entry) -or !(Test-LocalPath $exe) -or !(Test-LocalPath $scriptFile)) { throw 'Runtime' }
    # Keep the reviewed bytes read-locked until Blender exits.
    $runtimeLock = [IO.File]::Open($exe,'Open','Read','Read')
    $scriptLock = [IO.File]::Open($scriptFile,'Open','Read','Read')
    $expressionLock = [IO.File]::Open($expr,'Open','Read','Read')
    $textureLock = [IO.File]::Open($entry,'Open','Read','Read')
    $surfaceLock = [IO.File]::Open($layer,'Open','Read','Read')
    $surfaceHash = 'B9E27C60C07F7E3592466C90B4065201B4A985CC2361EE6AB08200194E05597E'
    if ((Get-FileHash -InputStream $surfaceLock -Algorithm SHA256).Hash -ne $surfaceHash) { throw 'Surface' }
    $textureHash = '8730C19EADBB84B30D7586E65EC125BCD01D71776B6F6EC73BFB94498B949C6C'
    if ((Get-FileHash -InputStream $textureLock -Algorithm SHA256).Hash -ne $textureHash) { throw 'Texture' }
    $expressionHash = 'F8D490E01392216EBC3D7EAD56780F248325FE45F20A73CE93D6D2E985B094D7'
    if ((Get-FileHash -InputStream $expressionLock -Algorithm SHA256).Hash -ne $expressionHash) { throw 'Entry' }
    if ((Get-FileHash -InputStream $runtimeLock -Algorithm SHA256).Hash -ne '8959B9801E03F57181DF777B851119C82259820BC765E43754BFFB0468B4254F') { throw 'Runtime' }
    $scriptHash = 'D6C565EA7168C688B4D81CA1AE0F5E387E75E77A2CAE71A7F3CA91061C26EADF'
    if ((Get-FileHash -InputStream $scriptLock -Algorithm SHA256).Hash -ne $scriptHash) { throw 'Script' }

    $reason = '无法创建独立输出目录，请检查项目位置、磁盘空间和写入权限。'
    $id = [Guid]::NewGuid().ToString('N')
    $work = New-LocalDirectory $root 'work'
    if ($Headless) {
        $job = New-LocalDirectory $work ('run-' + $id)
        $destination = $job
    } else {
        $job = New-LocalDirectory $work ('texture-' + $id)
        $destination = New-LocalDirectory $root $outputName
    }
    $stage = New-LocalDirectory $job 'stage'
    $cache = New-LocalDirectory $job 'private'
    $config = [Diagnostics.ProcessStartInfo]::new()
    $config.FileName = $exe
    $config.WorkingDirectory = $cache
    $config.UseShellExecute = $false
    $config.CreateNoWindow = $true
    $config.RedirectStandardInput = $true
    $config.RedirectStandardOutput = $true
    $config.RedirectStandardError = $true
    $config.Arguments = '--background --factory-startup --disable-autoexec --offline-mode --python-exit-code 17 --python "' + $entry + '"'
    $vars = $config.EnvironmentVariables
    $vars.Clear()
    foreach ($key in @('SystemRoot','WINDIR','SystemDrive','ProgramData','ProgramFiles','ProgramFiles(x86)','ProgramW6432','NUMBER_OF_PROCESSORS','PROCESSOR_ARCHITECTURE')) {
        $vars[$key] = [Environment]::GetEnvironmentVariable($key)
    }
    $vars['PATH'] = "$env:SystemRoot\System32;$env:SystemRoot"
    foreach ($key in @('USERPROFILE','HOME','APPDATA','LOCALAPPDATA','TEMP','TMP','BLENDER_USER_RESOURCES')) { $vars[$key] = $cache }
    foreach ($leaf in @('config','scripts','extensions','cache','datafiles')) {
        $vars['BLENDER_USER_' + $leaf.ToUpperInvariant()] = New-LocalDirectory $cache $leaf
    }
    $vars['CUDA_CACHE_PATH'] = $cache
    $vars['OPTIX_CACHE_PATH'] = $cache
    $vars['FM_STAGE'] = $stage
    $vars['FM_FORMAT'] = $format

    if (!$Headless) {
        $window = [Windows.Forms.Form]::new()
        $window.Text = $title
        $window.StartPosition = 'CenterScreen'
        $window.FormBorderStyle = 'FixedDialog'
        $window.ControlBox = $false
        $window.ClientSize = [Drawing.Size]::new(420,106)
        $status = [Windows.Forms.Label]::new()
        $status.SetBounds(18,14,390,48)
        $bar = [Windows.Forms.ProgressBar]::new()
        $bar.SetBounds(18,70,380,12)
        $bar.Style = 'Marquee'
        $window.Controls.AddRange(@($status,$bar))
        $status.Text = '尝试减轻成团的肤色变化。分区未启用或色差为零时，跳过柔化。'
        $window.Show()
        [Windows.Forms.Application]::DoEvents()
    }
    $reason = '柔化肤色精修没有完成，请检查数据完整性、磁盘空间与可用内存。原作保持不变。'
    $child = [Diagnostics.Process]::new()
    $child.StartInfo = $config
    $timer = [Diagnostics.Stopwatch]::StartNew()
    $started = $child.Start()
    $stdout = $child.StandardOutput.ReadToEndAsync()
    $stderr = $child.StandardError.ReadToEndAsync()
    $transfer = $sourceStream.CopyToAsync($child.StandardInput.BaseStream)
    $closed = $false
    while (!$child.WaitForExit(200)) {
        if (!$closed -and $transfer.IsCompleted) {
            [void]$transfer.GetAwaiter().GetResult()
            $child.StandardInput.Close()
            $closed = $true
        }
        if ($timer.Elapsed.TotalMinutes -gt 45) {
            $reason = '本次柔化肤色精修超过 45 分钟，已停止，原作保持不变。'
            $child.Kill()
            throw 'Timeout'
        }
        if ($window) {
            $status.Text = "正在后台进行柔化肤色精修 · 已用 $([int]$timer.Elapsed.TotalSeconds) 秒" + [Environment]::NewLine + '按原设置细化肤质，另按色差强度柔化大块斑驳。'
            [Windows.Forms.Application]::DoEvents()
        }
    }
    if ($stdout.Result.Contains('FM_REJECT')) { $reason = '数据损坏或模型与工作台不匹配，请从工作台重新导出。' }
    if ($Headless) {
        $stdout.Result.Split([char]10) | Where-Object { $_ -match '^FM_[A-Z]+( [0-9a-zA-Z_.-]+)*\s*$' }
    }
    if ($child.ExitCode -ne 0 -or !$stdout.Result.Contains('FM_READY')) { throw 'Cycles' }
    $markers = @($stdout.Result.Split([char]10) | Where-Object { $_ -match "^FM_TEXTURE (ON|OFF) $count\s*$" })
    if ($markers.Count -ne 1) { throw 'Texture stage not confirmed' }
    $effects = @($stdout.Result.Split([char]10) | Where-Object { $_ -match '^FM_SURFACE (GRAIN-SKIN-LIP|GRAIN-SKIN|GRAIN-LIP|SKIN-LIP|GRAIN|SKIN|LIP|OFF) [0-9]+\s*$' })
    if ($effects.Count -ne 1) { throw 'Surface stage not confirmed' }
    $mode = $effects[0].Split(' ')[1]
    if (($mode -eq 'OFF') -ne $markers[0].StartsWith('FM_TEXTURE OFF')) { throw 'Surface mismatch' }
    $note = if ($mode -eq 'OFF') {
        '毛孔、皮肤光泽和唇光均为零，已按原材质出图。'
    } else {
        $parts = @()
        if ($mode.Contains('GRAIN')) { $parts += '皮肤起伏' }
        if ($mode.Contains('SKIN')) { $parts += '皮肤反光' }
        if ($mode.Contains('LIP')) { $parts += '唇部反光' }
        '已按区域细化' + ($parts -join '、') + '。'
    }
    $toneResult = @($stdout.Result.Split([char]10) | Where-Object { $_ -match "^FM_TONE (ON|OFF) $count [0-9]+\s*$" })
    if ($toneResult.Count -ne 1) { throw 'Tone status missing' }
    if ($toneResult[0].StartsWith('FM_TONE ON')) {
        if ($mode -eq 'OFF') { throw 'Tone status mismatch' }
        $note += '已按色差强度柔化肤色。'
    } elseif ($mode -ne 'OFF') {
        $note += '色差为零，已跳过柔化。'
    }
    if (!(Test-LocalPath $stage) -or !(Test-LocalPath $destination) -or [IO.Directory]::GetFileSystemEntries($stage).Length -ne 2) { throw 'Stage' }
    foreach ($leaf in $products) {
        $product = [IO.FileInfo]::new([IO.Path]::Combine($stage,$leaf))
        if (!$product.Exists -or !(Test-LocalPath $product.FullName) -or $product.Length -lt 1024) { throw 'Output' }
    }
    $name = (Get-Date -Format 'yyyy-MM-dd_HHmmss') + '-' + $id.Substring(0,8)
    $folder = [IO.Path]::Combine($destination,$name)
    [IO.Directory]::Move($stage,$folder)
    $duration = [Math]::Round($timer.Elapsed.TotalSeconds,1)
    if ($Headless) {
        Write-Output ("FM_RESULT run-{0}/{1} {2}s" -f $id,$name,$duration)
    } else {
        $window.Close()
        $message = "$note 用时 $duration 秒。请在此试用入口旁的「$outputName」目录查看 $name。" + [Environment]::NewLine
        $message += $products[1] + ' 是成品图，' + $products[0] + ' 可继续编辑。'
        [void][Windows.Forms.MessageBox]::Show($message,$title,'OK','Information')
    }
} catch {
    if ($window) { $window.Close() }
    if ($Headless) { Write-Output "FM_STOP $reason" }
    else { [void][Windows.Forms.MessageBox]::Show($reason,$title,'OK','Warning') }
    exit 1
} finally {
    if ($sourceStream) { $sourceStream.Dispose() }
    if ($child) {
        if ($started -and !$child.HasExited) { $child.Kill() }
        $child.Dispose()
    }
    if ($toneLock) { $toneLock.Dispose() }
    if ($surfaceLock) { $surfaceLock.Dispose() }
    if ($textureLock) { $textureLock.Dispose() }
    if ($expressionLock) { $expressionLock.Dispose() }
    if ($scriptLock) { $scriptLock.Dispose() }
    if ($runtimeLock) { $runtimeLock.Dispose() }
    if ($window) { $window.Dispose() }
}
