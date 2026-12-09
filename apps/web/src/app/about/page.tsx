'use client';

import Link from 'next/link';
import { motion } from 'framer-motion';
import { MarketingLayout } from '../../components/marketing-layout';
import { FullScreenHero } from '../../components/full-screen-hero';
import { breadcrumbLd, jsonLd } from '@/lib/seo';

export default function AboutPage() {
  return (
    <MarketingLayout>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLd(breadcrumbLd([{ name: 'About', path: '/about' }]))} />
      <FullScreenHero
        eyebrow="About CampaignSites"
        title="Party-neutral campaign websites for every candidate"
        description="We believe every candidate and cause deserves a modern, secure campaign website. CampaignSites removes complexity so teams can focus on winning voters."
        gradientFrom="from-blue-900"
        gradientVia="via-cyan-900"
        gradientTo="to-blue-900"
        primaryCta={{ label: 'Get Started', href: '/get-started' }}
        secondaryCta={{ label: 'See Features', href: '/features' }}
      />

      {/* Mission Section */}
      <section className="px-6 py-20 bg-white">
        <div className="max-w-4xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Our Mission</h2>
            <p className="text-xl text-gray-600">
              Build the infrastructure that modern political campaigns need to move fast and win.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-8">
            {[
              {
                icon: '⚡',
                title: 'Speed',
                desc: 'From brief to live in hours, not weeks. No design overhead, no deployment friction.',
              },
              {
                icon: '🛡️',
                title: 'Safety',
                desc: 'Built-in security, accessibility, and compliance. Ship with confidence. Launch qualified.',
              },
              {
                icon: '🎯',
                title: 'Strategy',
                desc: 'Integrated analytics and integrations. Data flows where it matters. Teams stay aligned.',
              },
            ].map((item, idx) => (
              <motion.div
                key={item.title}
                className="p-8 rounded-2xl bg-gradient-to-br from-blue-50 to-cyan-50 border border-blue-200 hover:shadow-lg transition hover:border-blue-300"
                initial={{ opacity: 0, y: 8 }}
                whileInView={{ opacity: 1, y: 0 }}
                transition={{ delay: Math.min(idx, 6) * 0.04 }}
              >
                <div className="text-4xl mb-4">{item.icon}</div>
                <h3 className="text-xl font-bold mb-2">{item.title}</h3>
                <p className="text-gray-600">{item.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Why We Built This */}
      <section className="px-6 py-20 bg-gradient-to-br from-gray-50 to-gray-100">
        <div className="max-w-5xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">Why We Built CampaignSites</h2>
          </div>

          <div className="space-y-8">
            {[
              {
                heading: 'Campaign teams were wasting time on infrastructure',
                body: 'Sites were being built from scratch. Teams juggled freelancers, contractors, and incompatible tools. A simple homepage took weeks. Compliance reviews were manual. Integrations were fragile.',
                icon: '⏳',
              },
              {
                heading: 'Campaigns deserved better',
                body: 'Modern platforms exist for SaaS, e-commerce, and nonprofits. But political campaigns? They were still living in 2015. Candidates and causes needed a built-for-purpose platform, not jury-rigged solutions.',
                icon: '🚀',
              },
              {
                heading: 'Technology was leaving teams behind',
                body: 'AI was accelerating development everywhere—except for campaigns. We saw an opportunity to give campaigns the same speed and quality that enterprises use daily.',
                icon: '🤖',
              },
            ].map((item, idx) => (
              <motion.div
                key={item.heading}
                className="p-8 rounded-2xl bg-white border border-gray-200 hover:shadow-lg transition"
                initial={{ opacity: 0, x: idx % 2 === 0 ? -20 : 20 }}
                whileInView={{ opacity: 1, x: 0 }}
                transition={{ delay: Math.min(idx, 6) * 0.04 }}
              >
                <div className="flex items-start gap-4">
                  <div className="text-3xl flex-shrink-0">{item.icon}</div>
                  <div>
                    <h3 className="text-xl font-bold mb-2">{item.heading}</h3>
                    <p className="text-gray-600">{item.body}</p>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Core Values */}
      <section className="px-6 py-20 bg-white">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-4xl md:text-5xl font-bold mb-4">How We Work</h2>
            <p className="text-lg text-gray-600">Principles that guide every decision we make.</p>
          </div>

          <div className="grid md:grid-cols-2 gap-8">
            {[
              {
                title: 'Bias Toward Action',
                desc: 'Campaign seasons are short. We ship fast. We iterate quickly. We get out of the way so campaigns can move.',
              },
              {
                title: 'Security First',
                desc: 'Political campaigns are targets. We build with hardened security as a foundation, not an afterthought, and we say plainly what we do and do not do.',
              },
              {
                title: 'Platform Independence',
                desc: 'Your data is yours. You can export everything. You can move to another provider. We earn your trust by removing lock-in.',
              },
              {
                title: 'Radical Accessibility',
                desc: 'Every feature must be usable by teams with varying technical skills. No obscure CLIs. No steep learning curves. Democratic tools for all.',
              },
              {
                title: 'Inclusivity',
                desc: 'We build for candidates at every level—federal, state, local, and ballot measures. Campaigns of any size deserve modern tooling.',
              },
              {
                title: 'Stewardship',
                desc: 'We take our responsibility to democracy seriously. Our product serves candidates and causes, and we protect that trust.',
              },
            ].map((value, idx) => (
              <motion.div
                key={value.title}
                className="p-8 rounded-2xl border border-gray-200 bg-gradient-to-br from-gray-50 to-white hover:shadow-lg transition hover:border-blue-300"
                initial={{ opacity: 0, scale: 0.95 }}
                whileInView={{ opacity: 1, scale: 1 }}
                transition={{ delay: Math.min(idx, 6) * 0.04 }}
              >
                <h3 className="text-xl font-bold mb-3">{value.title}</h3>
                <p className="text-gray-600">{value.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="px-6 py-20 bg-white">
        <div className="max-w-4xl mx-auto text-center rounded-3xl border border-blue-100 bg-gradient-to-br from-blue-50 via-cyan-50 to-blue-50 p-12 md:p-16 shadow-xl">
          <h2 className="text-4xl md:text-5xl font-bold mb-5 bg-gradient-to-r from-blue-700 to-cyan-700 bg-clip-text text-transparent">
            Help Teams Build Faster
          </h2>
          <p className="text-xl text-gray-600 mb-10">
            Join the campaigns changing how modern political campaigns launch and win online.
          </p>
          <div className="flex flex-col sm:flex-row items-center justify-center gap-4">
            <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
              <Link
                href="/get-started"
                className="px-8 py-4 bg-gradient-to-r from-blue-600 to-cyan-600 text-white rounded-full text-lg font-semibold hover:shadow-2xl transition inline-block"
              >
                Get Started Today
              </Link>
            </motion.div>
            <motion.div whileHover={{ scale: 1.05 }} whileTap={{ scale: 0.95 }}>
              <Link
                href="/features"
                className="px-8 py-4 bg-white border-2 border-gray-300 text-gray-700 rounded-full text-lg font-semibold hover:border-gray-400 hover:shadow-lg transition inline-block"
              >
                Explore Features
              </Link>
            </motion.div>
          </div>
        </div>
      </section>
    </MarketingLayout>
  );
}
