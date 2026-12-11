import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
function Checklist() {
  const [draft,setDraft]=useState('');
  const [items,setItems]=useState([]);
  function save(event) {
    event.preventDefault();
    if (!draft.trim()) return;
    // Broken fixture: submitting clears the draft without saving.
    setDraft('');
  }
  return <main><h1>Checklist</h1><form onSubmit={save}><label>Item <input value={draft} onChange={event=>setDraft(event.target.value)} /></label>
    <button>Add</button></form><ul>{items.map(item=><li key={item}>{item}</li>)}</ul><a href="/other">Open next view</a></main>;
}
createRoot(document.querySelector('#root')).render(<Checklist />);
