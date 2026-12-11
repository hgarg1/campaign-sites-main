/**
 * @jest-environment node
 *
 * ADD-12: the "needs a new component" notice says what the brief asks, not
 * only that there is one.
 */
jest.mock('@/lib/database', () => ({ prisma: {} }));
jest.mock('@/lib/notifications', () => ({ notifyStaffWithClaim: jest.fn() }));
jest.mock('@/lib/email-service', () => ({ emailService: { send: jest.fn() } }));
jest.mock('@/lib/build-notifications', () => ({ ensureNotificationTemplate: jest.fn() }));

import { briefGist } from '@/lib/addition-staff';

describe('briefGist', () => {
  it('says what was asked, the fields and the closest sections', () => {
    const fit = {
      kind: 'component',
      brief: {
        asks: "A section about the campaign's volunteer weekends.",
        fields: [{ name: 'heading' }, { name: 'meetingLocation' }, { name: 'schedule' }],
        closest: ['signup.card', 'contact.simple', 'layout.zigzag', 'extra.one'],
        missing: 'Nothing fits.',
      },
    };
    expect(briefGist(fit)).toBe(
      "Asked for: A section about the campaign's volunteer weekends. It needs 3 fields: heading, meetingLocation, schedule. Closest sections: signup.card, contact.simple, layout.zigzag.",
    );
  });

  it('keeps long model text short, and says nothing for a fit without a brief', () => {
    expect(briefGist({ brief: { asks: 'x'.repeat(500) } })).toMatch(/^Asked for: x{239}…$/);
    expect(briefGist({ kind: 'failed' })).toBe('');
    expect(briefGist(null)).toBe('');
    expect(briefGist({ brief: { fields: 'nope', closest: [1, null] } })).toBe('');
  });
});
