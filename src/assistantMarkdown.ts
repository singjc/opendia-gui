/** A deliberately small, safe Markdown subset. All text renders via React escaping; no raw HTML. */
export type MarkdownBlock = {type:'paragraph'|'heading'|'bullet'|'number'|'code'|'quote';text:string;level?:number};

export function parseAssistantMarkdown(source:string):MarkdownBlock[] {
  const lines=source.replace(/\r\n/g,'\n').split('\n');
  const blocks:MarkdownBlock[]=[];
  let paragraph:string[]=[];
  let code:string[]=[];
  let fence=false;
  const flush=()=>{if(paragraph.length){blocks.push({type:'paragraph',text:paragraph.join(' ')});paragraph=[];}};
  for(const line of lines){
    if(/^\s*```/.test(line)){flush();if(fence){blocks.push({type:'code',text:code.join('\n')});code=[];}fence=!fence;continue;}
    if(fence){code.push(line);continue;}
    if(!line.trim()){flush();continue;}
    const heading=line.match(/^\s*(#{1,4})\s+(.+)$/);
    const bullet=line.match(/^\s*[-*+]\s+(.+)$/);
    const numbered=line.match(/^\s*(\d+)[.)]\s+(.+)$/);
    const quoted=line.match(/^\s*>\s?(.*)$/);
    if(heading||bullet||numbered||quoted){
      flush();
      if(heading)blocks.push({type:'heading',text:heading[2],level:heading[1].length});
      else if(bullet)blocks.push({type:'bullet',text:bullet[1]});
      else if(numbered)blocks.push({type:'number',text:numbered[2],level:Number(numbered[1])});
      else if(quoted)blocks.push({type:'quote',text:quoted[1]});
    }else paragraph.push(line.trim());
  }
  flush();
  if(fence)blocks.push({type:'code',text:code.join('\n')});
  return blocks;
}
