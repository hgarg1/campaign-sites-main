'use client';

import { GonePanel } from '@/components/admin/shared/GonePanel';
import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AdminLayout } from '@/components/admin/shared';
import { ConfirmationModal } from '@/components/shared/ConfirmationModal';
import {
  WebsiteOverview,
  BuildJobsTimeline,
  WebsitePagesSection,
  WebsiteIntegrationsSection,
  LLMLogsViewer,
  TestSiteControl,
  IdentityControl,
  WebsiteLinksPanel,
} from '@/components/admin/websites';
import {
  useWebsite,
  useWebsitePages,
  useWebsiteIntegrations,
} from '@/hooks/useWebsites';
import { useBuildJobs, useLLMLogs } from '@/hooks/useBuildJobs';
import { useToast } from '@/components/admin/shared/ToastContext';
import { PageLoading } from '@/components/ui/Skeleton';

export default function WebsiteDetailPage() {
  const params = useParams();
  const router = useRouter();
  const { showToast } = useToast();
  const websiteId = params.id as string;

  const [rebuilding, setRebuilding] = useState(false);
  const [rebuildModal, setRebuildModal] = useState(false);
  const [deleteModal, setDeleteModal] = useState(false);

  // LIVE-17: deleted elsewhere while open (archiving keeps it, so this is a real deletion).
  const [gone, setGone] = useState(false);
  const { data: website, loading, error: websiteError, triggerRebuild, deleteWebsite } = useWebsite(websiteId, { onGone: () => setGone(true) });
  const { data: pages, loading: pagesLoading } = useWebsitePages(websiteId);
  const { data: integrations, loading: integrationsLoading } = useWebsiteIntegrations(websiteId);
  const { data: buildJobs, loading: jobsLoading } = useBuildJobs({ websiteId, pageSize: 50 });
  const { data: llmLogs, loading: logsLoading } = useLLMLogs(websiteId);

  const handleRebuild = async (justification?: string) => {
    if (!justification?.trim()) {
      showToast('error', 'A justification is required to start a build');
      return;
    }
    try {
      setRebuilding(true);
      const run = await triggerRebuild(justification.trim());
      showToast(
        'success',
        run.publishes
          ? 'Build started. The new release goes live when it passes.'
          : 'Build started. The site is not live, so the release will be held for the campaign to publish.'
      );
      setRebuildModal(false);
    } catch (error) {
      showToast('error', error instanceof Error ? `Build not started: ${error.message}` : 'Failed to start the build');
    } finally {
      setRebuilding(false);
    }
  };

  const handleDelete = async (justification?: string) => {
    if (!justification?.trim()) {
      showToast('error', 'Give a reason for archiving; it is recorded in the audit log');
      return;
    }
    try {
      setRebuilding(true);
      const { rendererPurged } = await deleteWebsite(justification.trim());
      showToast(
        rendererPurged ? 'success' : 'warning',
        rendererPurged
          ? 'Website archived. It now shows “This campaign has ended”.'
          : 'Website archived, but the renderer was not reached; the old page may show until its cache expires.'
      );
      setDeleteModal(false);
    } catch (error) {
      showToast('error', error instanceof Error ? `Not archived: ${error.message}` : 'Failed to archive the website');
    } finally {
      setRebuilding(false);
    }
  };

  if (loading) {
    return (
      <AdminLayout title="Loading..." subtitle="">
        <PageLoading />
      </AdminLayout>
    );
  }

  if (gone) {
    return (
      <AdminLayout title="Website deleted" subtitle="">
        <GonePanel what="website" backHref="/admin/portal/websites" backLabel="Back to Websites" />
      </AdminLayout>
    );
  }

  if (!website) {
    return (
      <AdminLayout title="Not Found" subtitle="">
        <div className="bg-white rounded-xl border border-gray-200 p-8 text-center">
          {/* A 503 (the database could not say) is not "not found": its message says to try again, and the page retries. */}
          <p className="text-gray-600" role="status">
            {websiteError && !/not found/i.test(websiteError.message) ? websiteError.message : 'Website not found'}
          </p>
          <button type="button"
            onClick={() => router.push('/admin/portal/websites')}
            className="mt-4 text-blue-600 hover:text-blue-700 font-medium"
          >
            ← Back to Websites
          </button>
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout
      title={website.name}
      subtitle={`Website Details - ${website.slug}`}
    >
      {/* Back Button */}
      <button type="button"
        onClick={() => router.push('/admin/portal/websites')}
        className="mb-4 sm:mb-6 min-h-11 sm:min-h-0 text-blue-600 hover:text-blue-700 font-medium flex items-center gap-2"
      >
        ← Back to Websites
      </button>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 sm:gap-6">
        {/* Main Content */}
        <div className="lg:col-span-2 space-y-4 sm:space-y-6">
          {/* Overview */}
          <WebsiteOverview
            website={website}
            onTriggerRebuild={() => setRebuildModal(true)}
            onDelete={() => setDeleteModal(true)}
            rebuilding={rebuilding}
          />

          <WebsiteLinksPanel websiteId={websiteId} />

          {/* PW-415 */}
          <TestSiteControl websiteId={websiteId} />

          {/* SEO-47 */}
          <IdentityControl websiteId={websiteId} />

          {/* Build Jobs Timeline */}
          <BuildJobsTimeline
            jobs={buildJobs}
            loading={jobsLoading}
          />

          {/* LLM Execution Logs */}
          <LLMLogsViewer
            logs={llmLogs}
            loading={logsLoading}
          />
        </div>

        {/* Sidebar */}
        <div className="space-y-4 sm:space-y-6">
          {/* Pages */}
          <WebsitePagesSection
            pages={pages}
            loading={pagesLoading}
          />

          {/* Integrations */}
          <WebsiteIntegrationsSection
            integrations={integrations}
            loading={integrationsLoading}
          />
        </div>
      </div>

      {/* Rebuild Confirmation Modal */}
      <ConfirmationModal
        isOpen={rebuildModal}
        title="Trigger Website Rebuild"
        message="Are you sure you want to trigger a rebuild for this website? This may take several minutes."
        confirmText="Trigger Rebuild"
        cancelText="Cancel"
        icon="warning"
        showJustification={true}
        isLoading={rebuilding}
        isDangerous={false}
        onConfirm={handleRebuild}
        onCancel={() => setRebuildModal(false)}
      />

      {/* Archive confirmation (the delete route archives; nothing is deleted) */}
      <ConfirmationModal
        isOpen={deleteModal}
        title="Archive Website"
        message="The site will show “This campaign has ended” to visitors. Nothing is deleted: its pages, releases, submissions and domains are kept. There is no un-archive button yet."
        confirmText="Archive Website"
        cancelText="Cancel"
        icon="error"
        showJustification={true}
        isLoading={rebuilding}
        isDangerous={true}
        onConfirm={handleDelete}
        onCancel={() => setDeleteModal(false)}
      />
    </AdminLayout>
  );
}
