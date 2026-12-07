const form = document.querySelector('form');
const status = document.querySelector('[role=status]');
const key = location.hash.slice(1);
if (!/^[a-f0-9]{64}$/.test(key)) {
  form.hidden = true;
  status.textContent = 'Open the complete private link provided by your contractor.';
}
form.onsubmit = async event => {
  event.preventDefault();
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    const data = new FormData(form);
    const response = await fetch('/api/manager/rating',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({key,stars:Number(data.get('stars')),comment:data.get('comment')})});
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    form.hidden = true;
    status.textContent = 'Thank you. Your rating was saved.';
    history.replaceState(null,'',location.pathname);
  } catch (cause) {
    status.textContent = cause.message || 'The rating could not be saved.';
  } finally { button.disabled = false; }
};
