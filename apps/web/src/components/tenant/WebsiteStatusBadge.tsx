/** A website's pipeline status, in words, as a coloured pill. */
export const WEBSITE_STATUS_LABELS: Record<string, string> = {
  DRAFT: 'Draft',
  BUILDING: 'Building',
  AUDITING: 'Checking',
  DEPLOYING: 'Going live',
  PUBLISHED: 'Live',
  FAILED: 'Build failed',
};

const CLASSES: Record<string, string> = {
  PUBLISHED: 'bg-green-100 text-green-800',
  DRAFT: 'bg-yellow-100 text-yellow-800',
  BUILDING: 'bg-brand-100 text-brand-700',
  AUDITING: 'bg-brand-100 text-brand-700',
  DEPLOYING: 'bg-brand-100 text-brand-700',
  FAILED: 'bg-red-100 text-red-700',
};

/** The word for a status; an unknown code is shown as itself, capitalised once. */
export function websiteStatusLabel(status: string): string {
  return WEBSITE_STATUS_LABELS[status] ?? status.charAt(0) + status.slice(1).toLowerCase();
}

export function WebsiteStatusBadge({ status }: { status: string }) {
  return (
    <span className={`whitespace-nowrap rounded-full px-2 py-1 text-xs font-medium ${CLASSES[status] || 'bg-gray-100 text-gray-700'}`}>
      {websiteStatusLabel(status)}
    </span>
  );
}
