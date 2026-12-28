import { makePng, sitePlan } from './files.js';
import { startServer } from './server.js';

const ago = (hours) => new Date(Date.now() - hours * 3600e3);
const p = (name, address) => ({ name, address });
const html = `<div style="background:#eef3f7;padding:28px"><table align="center" width="520" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;font-family:Georgia,serif;color:#1d2b3a"><tr><td style="background:#1f5f5b;color:#fff;padding:34px;border-radius:12px 12px 0 0;font-size:28px">Ridge &amp; Pine</td></tr><tr><td style="padding:30px;font-size:16px;line-height:1.6"><p><b>Three huts, one weekend.</b></p><p>Snow is holding above 1,400 m and the valley track is clear. We picked three huts within a day of each other, each with a stove and a view worth the climb.</p><img src="https://images.example.test/hut.jpg" width="460" alt="A hut above the tree line"><p><a href="https://example.test/huts" style="background:#1f5f5b;color:#fff;padding:12px 22px;border-radius:8px;text-decoration:none">See the huts</a></p></td></tr></table></div>`;

export async function demoMail() {
  const work = await startServer({
    user: 'mila@northlight.test', password: 'demo-only', folders: ['Clients', 'Receipts'],
    messages: [
      { from: p('Jonas Weber', 'jonas@northlight.test'), to: 'mila@northlight.test', cc: 'tara@northlight.test', subject: 'Site plan, second pass', text: 'Hi Mila,\n\nI moved the entrance to the north side so the path no longer crosses the loading bay. The revised plan is attached.\n\nTwo things I would like your eye on:\n\n1. The turning circle by the gate\n2. Whether the bike shelter can lose a bay\n\nMore on the constraints: https://example.test/site/constraints\n\nJonas', attachments: [{ filename: 'site-plan.pdf', content: sitePlan() }, { filename: 'view-from-the-gate.png', content: makePng() }, { filename: 'site-plan-v2.txt', content: 'plan '.repeat(9000) }], date: ago(0.6) },
      { from: p('Tara Okafor', 'tara@northlight.test'), to: 'mila@northlight.test', subject: 'Thursday moved to 14:00', text: 'The client asked for an hour later. Same room, and I have updated the invite.', date: ago(3), flags: ['\\Flagged'] },
      { from: p('Ledger', 'billing@ledger.test'), to: 'mila@northlight.test', subject: 'Invoice 2041 was paid', text: 'Invoice 2041 was paid in full. The money should reach your account in two working days.', html: '<p>Invoice 2041 was paid in full.</p><p>See it at <a href="https://login.example.test/x">www.ledger.test/invoices</a></p>', date: ago(22), flags: ['\\Seen'] },
      { from: p('Henrik Dahl', 'henrik@dahlstudio.test'), to: 'mila@northlight.test', subject: 'Re: Photos from the opening', text: 'These are lovely, thank you. Could we use the third one for the website?', date: ago(49), flags: ['\\Seen', '\\Answered'] },
      ...Array.from({ length: 50 }, (_, i) => ({ from: p('Build Monitor', 'ci@northlight.test'), to: 'mila@northlight.test', subject: `Nightly build ${412 - i} passed`, text: 'All 318 checks passed.', date: ago(74 + i * 24), flags: ['\\Seen'] })),
    ],
  });
  const home = await startServer({
    user: 'mila.novak@home.test', password: 'demo-only',
    messages: [
      { from: p('Ridge & Pine', 'letters@ridgeandpine.test'), to: 'mila.novak@home.test', subject: 'Three huts, one weekend', html, date: ago(1.4) },
      { from: p('Ana Ilić', 'ana@example.test'), to: 'mila.novak@home.test', subject: 'Nedelja kod mame?', text: 'Ćao Mila,\n\nDa li dolazite u nedelju? Pravim pitu od višanja.\n\nAna', date: ago(6) },
      { from: p('City Library', 'desk@library.test'), to: 'mila.novak@home.test', subject: 'Your reservation is ready', text: 'The book you reserved is waiting at the front desk until Saturday.', date: ago(30), flags: ['\\Seen'] },
    ],
  });
  return {
    work, home,
    accounts: [
      { id: 'demo-work', provider: 'custom', name: 'Mila Novak', password: 'demo-only', ...work.account },
      { id: 'demo-home', provider: 'custom', name: 'Mila Novak', password: 'demo-only', ...home.account },
    ],
    close: () => { work.close(); home.close(); },
  };
}
