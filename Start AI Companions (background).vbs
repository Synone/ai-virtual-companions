' Starts AI Virtual Companions in the background (no window).
' Output goes to data\app.log. To start it automatically when Windows starts,
' put a shortcut to this file in your Startup folder (Win+R, type shell:startup).
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
folder = fso.GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = folder
If Not fso.FolderExists(folder & "\data") Then fso.CreateFolder(folder & "\data")
' Don't start a second copy if the app is already running.
Set http = CreateObject("MSXML2.ServerXMLHTTP")
On Error Resume Next
http.setTimeouts 1000, 1000, 1000, 1000
http.open "GET", "http://127.0.0.1:4310/api/status", False
http.send
If Err.Number = 0 And http.status = 200 Then WScript.Quit
On Error GoTo 0
sh.Run "cmd /c npm run dev > data\app.log 2>&1", 0, False
