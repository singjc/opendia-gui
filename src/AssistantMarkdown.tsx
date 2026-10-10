import { Fragment } from 'react';
import { parseAssistantMarkdown } from './assistantMarkdown.ts';

// Inline bold, italic and code only. React escapes raw HTML and URLs are not active links.
function inline(text:string) {
  return text.split(/(\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g).map((part,i) => {
    if(part.startsWith('**')&&part.endsWith('**'))return <strong key={i}>{part.slice(2,-2)}</strong>;
    if(part.startsWith('*')&&part.endsWith('*'))return <em key={i}>{part.slice(1,-1)}</em>;
    if(part.startsWith('`')&&part.endsWith('`'))return <code key={i}>{part.slice(1,-1)}</code>;
    return <Fragment key={i}>{part}</Fragment>;
  });
}
export default function AssistantMarkdown({text}:{text:string}) {
  return <div className="assistant-markdown">{parseAssistantMarkdown(text).map((b,i)=>{
    switch(b.type){
      case 'heading': return <div className="assistant-md-heading" role="heading" aria-level={b.level} key={i}>{inline(b.text)}</div>;
      case 'code':return <pre key={i}><code>{b.text}</code></pre>;
      case 'bullet':return <div className="assistant-md-list" key={i}><span aria-hidden="true">•</span><span>{inline(b.text)}</span></div>;
      case 'number':return <div className="assistant-md-list" key={i}><span aria-hidden="true">{b.level}.</span><span>{inline(b.text)}</span></div>;
      case 'quote':return <blockquote key={i}>{inline(b.text)}</blockquote>;
      default:return <p key={i}>{inline(b.text)}</p>;
    }
  })}</div>;
}
