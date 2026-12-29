const inbox = 'support@openregulations.ai';
const recordPattern = /^[\w.-]{2,100}$/;

export function removalLink(id) {
  const query = id && recordPattern.test(id) ? '?id=' + encodeURIComponent(id) : '';
  return `<a class="removal-link" href="/removal${query}">Privacy removal request</a>`;
}

export function removalPage(id) {
  const record = id && recordPattern.test(id) ? id : '';
  return `<section class="removal">
    <h1>Privacy removal request</h1>
    <p>Found personal information about you? Ask us to hide or redact it on OpenRegulations.ai. We can’t change the original record on Regulations.gov.</p>
    <form id="removal" autocomplete="off">
      <label for="record-id">Record ID</label>
      <input id="record-id" required maxlength="100" pattern="[a-zA-Z0-9_.\\-]{2,100}" value="${record}" aria-describedby="record-help">
      <small id="record-help">Use the ID shown on the record, such as EPA-HQ-OW-2021-0791-0001.</small>
      <label for="location">Where did you see it?</label>
      <select id="location">
        <option>Comment or record details</option>
        <option>Attachment</option>
        <option>Search results</option>
        <option>Analysis</option>
        <option>Other or unsure</option>
      </select>
      <p>Leave out sensitive details, ID documents and screenshots. For an attachment, you can add a page number in your email.</p>
      <div class="removal-actions"><button class="btn" type="submit">Open email draft</button>
        <button type="button" data-copy>Copy request</button></div>
      <div role="status"></div>
      <textarea hidden readonly aria-label="Request to copy" rows="7"></textarea>
    </form>
    <p>Review and send the draft in your email app. Opening or copying it doesn’t send a request. You can also email <a href="mailto:${inbox}">${inbox}</a> directly.</p>
  </section>`;
}

export function bindRemoval(form) {
  const status = form.querySelector('[role=status]');
  const fallback = form.querySelector('textarea');
  function draft() {
    const id = form.querySelector('#record-id').value;
    const area = form.querySelector('select').value;
    const subject = 'Privacy removal request for ' + id;
    const body = `Please review and hide or redact my personal information on OpenRegulations.ai.\r\n\r\nRecord ID: ${id}\r\nLocation: ${area}`;
    return { subject, body };
  }
  form.oninput = () => {
    fallback.hidden = true;
    status.textContent = '';
  };
  form.onsubmit = (event) => {
    event.preventDefault();
    const { subject, body } = draft();
    location.href = `mailto:${inbox}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  };
  form.querySelector('[data-copy]').onclick = async () => {
    if (!form.reportValidity()) return;
    const { body } = draft();
    try {
      await navigator.clipboard.writeText(body);
      status.textContent = 'Copied. Paste into an email to ' + inbox + ' and send it.';
    } catch {
      fallback.value = body;
      fallback.hidden = false;
      fallback.select();
      status.textContent = 'Copy the text below and email it to ' + inbox + '.';
    }
  };
}
