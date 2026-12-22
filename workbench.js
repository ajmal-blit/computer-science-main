document.addEventListener('DOMContentLoaded', () => {
  const search = document.getElementById('wb-search');
  const cards = Array.from(document.querySelectorAll('.wb-card'));
  if (search) search.addEventListener('input', () => {
    const query = search.value.trim().toLowerCase();
    cards.forEach(card => { card.hidden = !card.textContent.toLowerCase().includes(query); });
  });
  document.querySelectorAll('.wb-copy').forEach(button => {
    button.addEventListener('click', async () => {
      const code = button.parentElement.querySelector('.wb-code');
      if (!code) return;
      const original = button.textContent;
      try {
        await navigator.clipboard.writeText(code.textContent.trim());
        button.textContent = 'Copied';
      } catch (_) {
        const range = document.createRange();
        range.selectNodeContents(code);
        const selection = window.getSelection();
        selection.removeAllRanges();
        selection.addRange(range);
        button.textContent = 'Select and copy';
      }
      window.setTimeout(() => { button.textContent = original; }, 1600);
    });
  });
  const form = document.getElementById('subnet-form');
  if (form) form.addEventListener('submit', event => {
    event.preventDefault();
    const output = document.getElementById('subnet-result');
    const raw = document.getElementById('subnet-ip').value.trim();
    const prefix = Number(document.getElementById('subnet-prefix').value);
    const parts = raw.split('.');
    if (parts.length !== 4 || parts.some(part => !/^\d{1,3}$/.test(part) || Number(part) > 255)) {
      output.textContent = 'Enter a valid IPv4 address, for example 192.168.1.10.';
      return;
    }
    const ip = parts.reduce((value, part) => (value * 256 + Number(part)) >>> 0, 0) >>> 0;
    const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
    const network = (ip & mask) >>> 0;
    const broadcast = (network | (~mask >>> 0)) >>> 0;
    const toIp = value => [24,16,8,0].map(shift => (value >>> shift) & 255).join('.');
    const total = Math.pow(2, 32 - prefix);
    const usable = prefix >= 31 ? (prefix === 31 ? 2 : 1) : Math.max(0,total-2);
    const first = prefix >= 31 ? network : (network + 1) >>> 0;
    const last = prefix >= 31 ? broadcast : (broadcast - 1) >>> 0;
    output.textContent = [
      'Network address: ' + toIp(network),
      'Subnet mask: ' + toIp(mask),
      'Broadcast address: ' + toIp(broadcast),
      'Usable host range: ' + (prefix === 32 ? 'Single host only' : toIp(first) + ' – ' + toIp(last)),
      'Total addresses: ' + total.toLocaleString(),
      'Usable addresses: ' + usable.toLocaleString()
    ].join('\n');
  });
});
