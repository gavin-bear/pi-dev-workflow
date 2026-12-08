export default function mount(card) {
  const {el} = card;
  const header = document.createElement('h3');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const time = document.createElement('p');
  const list = document.createElement('div');
  const views = new Map();
  let data;
  el.style.cssText = 'padding: 12px; color: var(--text); overflow-wrap: anywhere;';
  el.replaceChildren(header,status,time,list);
  const elapsed = start => `${Math.max(0,Math.floor((Date.now()-start)/1000))} 秒`;
  const clock = () => { if (data && !data.done) time.textContent = `本次运行已用 ${elapsed(data.started)}`; };
  const timer = setInterval(clock,1000);
  function update(next) {
    data = next.props;
    if (!data) return;
    header.textContent = data.title;
    status.textContent = data.current;
    if (!data.done) clock();
    else time.textContent = '本次运行已结束';
    const keys = new Set();
    for (const phase of data.phases) {
      const key = phase.id;
      keys.add(key);
      let view = views.get(key);
      if (!view) {
        const details = document.createElement('details');
        const summary = document.createElement('summary');
        const rows = document.createElement('ul');
        details.append(summary,rows);
        list.append(details);
        view = {details,summary,rows};
        views.set(key,view);
      }
      view.summary.textContent = `${phase.label} · ${phase.ended ? '已结束' : '进行中'} · ${phase.rows.at(-1) ?? ''}`;
      const lines = phase.omitted ? [`另有 ${phase.omitted} 条较早的操作未展示`, ...phase.rows] : phase.rows;
      view.rows.replaceChildren(...lines.map(text => Object.assign(document.createElement('li'),{textContent:text})));
    }
    for (const [key, view] of views) if (!keys.has(key)) { view.details.remove(); views.delete(key); }
  }
  update(card);
  return {update,dispose:()=>clearInterval(timer)};
}
