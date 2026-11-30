import Home from "../page";


export default function DraftA() {
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: "document.documentElement.classList.add('phone-a');var q=new URLSearchParams(location.search),f=q.get('fill');document.documentElement.dataset.fill=q.get('table')==='tall'?'tall':f==='pnl'||f==='none'?f:'trends'" }} />
      <Home />
    </>
  );
}
