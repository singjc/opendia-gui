/** Privileged, explicit-user-action file chooser for the *installed localhost worker*.
 * No web-supplied command, script, path or executable is ever interpolated here.
 * The HTTP handler must canonicalize and authorize the selection before returning it.
 */
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
const executeFile=promisify(execFile);
const allowed=new Set(['raw','rawFolder','reference','output']);

function dialogSpec(platform,kind,root){
  if(!allowed.has(kind))throw new Error('Unsupported native file dialog request.');
  const directory=kind==='rawFolder'||kind==='output';
  const multiple=kind==='raw';
  const title=kind==='raw'?'Select DIA files (no copy)':kind==='rawFolder'?'Select a Bruker .d folder (no copy)':kind==='reference'?'Select FASTA or spectral library (no copy)':'Choose worker output folder';
  if(platform==='linux')return [
    {command:'zenity',args:['--file-selection',...(directory?['--directory']:[]),...(multiple?['--multiple','--separator=\n']:[]),`--title=${title}`,`--filename=${root}/`]},
    {command:'kdialog',args:[directory?'--getexistingdirectory':'--getopenfilename',root,...(multiple?['--multiple','--separate-output']:[]), '--title',title]},
  ];
  if(platform==='darwin'){
    // User-controlled root travels in argv, not inside AppleScript source.
    const script=directory
      ? 'on run argv\nset base to POSIX file (item 1 of argv)\nset chosen to choose folder with prompt (item 2 of argv) default location base\nreturn POSIX path of chosen\nend run'
      : `on run argv\nset base to POSIX file (item 1 of argv)\nset chosen to choose file with prompt (item 2 of argv) default location base${multiple?' with multiple selections allowed':''}\n${multiple?'set paths to {}\nrepeat with f in chosen\nset end of paths to POSIX path of f\nend repeat\nset AppleScript\'s text item delimiters to linefeed\nreturn paths as text':'return POSIX path of chosen'}\nend run`;
    return [{command:'osascript',args:['-e',script,root,title]}];
  }
  if(platform==='win32'){
    // Fixed PowerShell script, root/title travel solely through the environment.
    const script=`Add-Type -AssemblyName System.Windows.Forms; $root=$env:OPENDIA_DIALOG_ROOT; $title=$env:OPENDIA_DIALOG_TITLE;\n`+
      (directory
        ? '$d=New-Object System.Windows.Forms.FolderBrowserDialog; $d.Description=$title; $d.SelectedPath=$root; if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::WriteLine($d.SelectedPath) }'
        : `$d=New-Object System.Windows.Forms.OpenFileDialog; $d.Title=$title; $d.InitialDirectory=$root; $d.Multiselect=${multiple?'$true':'$false'}; if($d.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) { $d.FileNames | ForEach-Object { [Console]::WriteLine($_) } }`);
    return [{command:'powershell.exe',args:['-NoProfile','-NonInteractive','-STA','-Command',script],env:{OPENDIA_DIALOG_ROOT:root,OPENDIA_DIALOG_TITLE:title}}];
  }
  throw new Error(`Native file dialogs are not supported on platform ${platform}.`);
}

/** Returns [] after cancel; throws if no usable native chooser is installed. */
export async function pickNativePaths({kind,root,platform=process.platform,run=executeFile}={}){
  if(typeof root!=='string'||!root)throw new Error('Dialog requires an authorized initial root.');
  const options=dialogSpec(platform,kind,root);
  for(let i=0;i<options.length;i++){
    const option=options[i];
    try{
      const {stdout}=await run(option.command,option.args,{
        cwd:root,timeout:120_000,maxBuffer:64*1024,windowsHide:false,
        ...(option.env?{env:{...process.env,...option.env}}:{}),
      });
      const paths=String(stdout).split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
      if(paths.length>(kind==='raw'?64:1))throw new Error('The native picker selected too many files.');
      if(paths.some(p=>p.includes('\0')))throw new Error('Invalid native selection.');
      return paths;
    }catch(e){
      if(e.code==='ENOENT' && i+1<options.length)continue;
      if(e.code==='ENOENT')throw new Error('No native file dialog available. Install zenity or kdialog; the worker folder browser can be used as a fallback.');
      // On Linux GTK/Qt dialogs may signal cancel with exit 1; osascript cancellation uses -128.
      if((platform==='linux' && e.code===1 && !String(e.stderr??'').trim())||(platform==='darwin' && e.code===1 && /-128|User canceled/i.test(String(e.stderr))))return [];
      throw new Error(`Native file dialog failed: ${e.message}`);
    }
  }
  return [];
}
