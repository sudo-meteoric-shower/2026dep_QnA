# Make a local synthetic fixture set. No mic capture, playback, or network use.
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Speech
$questions=Get-Content -LiteralPath (Join-Path $PSScriptRoot 'speech_questions.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$dir=Join-Path (Split-Path $PSScriptRoot) 'private/speech-fixtures'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$s=[System.Speech.Synthesis.SpeechSynthesizer]::new()
try {
    $s.SelectVoice('Microsoft Huihui Desktop')
    $format=[System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,[System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,[System.Speech.AudioFormat.AudioChannel]::Mono)
    foreach($item in $questions) {
        if($item.id -notmatch '^net\d{2}$'){throw 'Invalid fixture id'}
        $s.SetOutputToWaveFile((Join-Path $dir ($item.id+'.wav')),$format)
        $s.Speak($item.spoken)
        $s.SetOutputToNull()
    }
} finally { $s.Dispose() }
Write-Output ("Generated {0} offline WAV files." -f @($questions).Count)
