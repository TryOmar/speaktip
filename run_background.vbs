' ======================================================================
' 24/7 AI Voice Transcriber & Real-Time English Coach
' Silent Background Launcher (No CMD / Terminal Window)
' Lives purely in the Windows System Tray (Green/Orange Circle)
' ======================================================================

Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

strScriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
strPythonw = strScriptDir & "\.venv\Scripts\pythonw.exe"
strMain = strScriptDir & "\main.py"

If Not fso.FileExists(strPythonw) Then
    MsgBox "Python virtual environment not found at: " & vbCrLf & strPythonw, vbCritical, "Voice Coach Error"
    WScript.Quit 1
End If

' Run pythonw.exe completely hidden (window style 0, bWaitOnReturn False)
WshShell.CurrentDirectory = strScriptDir
WshShell.Run """" & strPythonw & """ """ & strMain & """ --minimized", 0, False
