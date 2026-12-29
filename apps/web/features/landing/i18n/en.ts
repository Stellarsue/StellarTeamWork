import type { LandingDict } from "./types";

export function createEnDict(): LandingDict {
  return {
    copyright: "© {year} Stellarsue. All rights reserved.",
    licensing: {
      title: "Licensing",
      intro: [
        "Stellarsue is released under the [Stellarsue License](https://github.com/multica-ai/multica/blob/main/LICENSE): the Apache License 2.0 with a few additional conditions. The source code is public, and using Stellarsue inside your own organization is free, including self-hosting it for your whole team.",
        "The main additional condition covers hosted use: offering Stellarsue to people outside your organization requires a commercial license. This page shows where that line falls, using the questions we hear most often. It is a plain-language guide, not legal advice. If anything here differs from the LICENSE, the LICENSE controls.",
      ],
      rule: {
        title: "The rule of thumb",
        text: "Is anyone outside your organization driving the instance — creating issues, talking to agents, or triggering work? If so, through any interface (web, Slack, or API), that is a hosted service. If they only receive results your team produced with Stellarsue, that is internal use.",
      },
      scenarios: {
        title: "Common scenarios",
        scenarioColumn: "Scenario",
        licenseColumn: "Commercial license",
        required: "Required",
        notRequired: "Not required",
        items: [
          {
            scenario: "Your organization uses Stellarsue internally",
            example: "Self-hosted, across any number of workspaces.",
            required: false,
          },
          {
            scenario:
              "You deploy Stellarsue for a client, who owns it and uses it internally",
            example: "Implementation, training, consulting, or customization work.",
            required: false,
          },
          {
            scenario:
              "Your team uses Stellarsue to do work for clients, who only receive the deliverables",
            example:
              "An agency that runs its content production in Stellarsue and ships the finished work.",
            required: false,
          },
          {
            scenario:
              "Agents only push reports or notifications to a client\u2019s Slack channel",
            example:
              "The client reads them but never interacts with the instance.",
            required: false,
          },
          {
            scenario:
              "You run and manage Stellarsue instances for clients on your own infrastructure",
            example: "A managed service, whether or not you charge for it.",
            required: true,
          },
          {
            scenario: "People outside your organization sign in to your instance",
            example: "Clients, partners, or the public get their own accounts.",
            required: true,
          },
          {
            scenario:
              "People outside your organization drive your instance through another entry point",
            example:
              "A public website backed by Stellarsue, a Slack integration, or an API \u2014 even when it is free.",
            required: true,
          },
          {
            scenario: "You embed Stellarsue in a product you sell or distribute",
            example: "Stellarsue ships as a component of another commercial offering.",
            required: true,
          },
        ],
      },
      sections: [
        {
          heading: "Other conditions",
          bullets: [
            "Branding: keep the Stellarsue logo, product name, and the copyright and attribution information shown in the Stellarsue interface, unless we have given you a written branding waiver.",
            "Attribution: if you build on Stellarsue\u2019s backend, daemon, or CLI without the Stellarsue interface, keep the copyright and NOTICE information, and state in your user-facing documentation that your product is built on Stellarsue, with a link to the [GitHub repository](https://github.com/multica-ai/multica).",
            "Forks: publishing the source code of a fork is not a hosted service and needs no commercial license. Anyone who operates a hosted service from that fork needs their own.",
            "A commercial license and a branding waiver are separate grants. One does not include the other.",
          ],
        },
        {
          heading: "Features in the official images",
          paragraphs: [
            "The official Docker images and the desktop app include some features whose code lives in the server/ee and packages/ee directories, such as project folders. These files have [their own license](https://github.com/multica-ai/multica/blob/main/server/ee/LICENSE). For now they are free to use and modify with no license key, on the same terms as the rest of Stellarsue: self-hosting the official images inside your organization, these features included, is free, and offering them to others needs a commercial license.",
            "A later release may require a license key for these features. That will apply only from that release on; a release you already run keeps the terms it shipped with.",
          ],
        },
      ],
    },
    privacy: {
      title: "Privacy Policy",
      lastUpdated: "Last updated: October 22, 2026",
      intro: [
        "This Privacy Policy explains how Index Labs (Hong Kong) Limited (“Stellarsue”, “we”, “us”) collects, uses, and shares personal information when you visit multica.ai, contact us, or use Stellarsue Cloud, our hosted service, including the web, desktop, and mobile apps.",
        "It does not cover Stellarsue deployments you host yourself. The operator of a self-hosted deployment controls its data, and any AI providers, integrations, or analytics it uses depend on how they configure it. The only thing a self-hosted server sends us is a daily usage snapshot: a random ID for the deployment, so snapshots from the same server can be linked; the server version; approximate counts of workspaces, members, agents, and connected daemons; the number of agent runs started, completed, failed, and cancelled that day; and approximate counts of members who opened the web or desktop app, and of members who personally started an agent run, over the previous 1, 7, and 28 days. It contains no names, email addresses, or content. Setting DO_NOT_TRACK=1 turns off this snapshot.",
      ],
      sections: [
        {
          heading: "Information we collect",
          bullets: [
            "Account information: your name, email address, and profile picture. If you sign in with Google, we receive your name, email address, and profile picture from Google. You can also add profile details such as language, time zone, and a short bio, and answer onboarding questions such as your role, your use case, and how you heard about Stellarsue.",
            "Content you create: workspaces, issues, comments, chat messages, attachments, agent instructions, and anything else you or your agents put into Stellarsue Cloud.",
            "Contact Sales inquiries: your name, business email, company name and size, country or region, use case, goals, and communication preferences. To prevent abuse, we also record the IP address and browser user agent the form was sent from.",
            "Billing information: subscription payments are handled by Stripe on pages hosted by Stripe. We never receive or store your full card details.",
            "Usage and device information: app version, operating system, client type, and a randomly generated installation ID; the name of each machine you connect as a runtime (its hostname by default); and crash and error reports. Before a report is sent, we filter recognizable email addresses and credentials out of the error message, but reports can still contain other details about what went wrong.",
            "Feedback: when you send feedback, we receive your message along with the page, app version, operating system, and any error details.",
          ],
        },
        {
          heading: "How we use information",
          bullets: [
            "To provide, operate, and secure Stellarsue Cloud, including signing you in, syncing your workspaces, and delivering notifications and invitations.",
            "To respond to Contact Sales inquiries and support requests.",
            "To send service messages such as sign-in codes and workspace invitations. We only send product updates or marketing if you opted in, and you can unsubscribe at any time.",
            "To understand how Stellarsue is used, fix bugs, and improve the product.",
            "To prevent abuse and meet our legal obligations.",
          ],
        },
        {
          heading: "Legal bases",
          paragraphs: [
            "Where the law requires a legal basis for processing, we rely on performing our contract with you, to provide Stellarsue Cloud; our legitimate interests in securing, supporting, and improving Stellarsue and responding to inquiries; your consent, for marketing messages; and compliance with our legal obligations.",
          ],
        },
        {
          heading: "AI features",
          paragraphs: [
            "Your coding agents run on your own machines or on runtimes you connect, using the coding tools and accounts you set up. An agent running on your machine does not mean the model runs there: those tools send prompts, code, files, and tool results to their model providers, under the terms of the tool and account you use. Stellarsue coordinates their work.",
            "Some Stellarsue Cloud features, such as chat titles and suggested follow-ups, send your first chat message or a few recent messages to a third-party large language model provider we choose, to generate the result. Stellarsue does not use your content to train AI models.",
          ],
        },
        {
          heading: "Cookies and analytics",
          paragraphs: [
            "We use cookies that are needed to keep you signed in, protect against cross-site request forgery, and give you access to files you uploaded. We also use a cookie that remembers which campaign or website referred you, for up to 30 days, and cookies that remember your language and the last workspace you opened.",
            "We use PostHog to understand product usage and to collect crash reports. When you are signed in, PostHog receives your account name and email so we can match reports to your account. We do not use advertising cookies, and we do not sell your personal information.",
          ],
        },
        {
          heading: "Who we share information with",
          paragraphs: [
            "Information you put into a workspace is visible to its other members and admins, and to the agents and integrations they authorize, according to the workspace’s permissions. If your workspace belongs to an organization, that organization manages its content and may handle requests about it.",
            "We also disclose information when the law requires it, and to a buyer or successor if Stellarsue is involved in a merger, acquisition, or sale of assets.",
            "Beyond that, we share personal information only with the service providers that help us run Stellarsue and with integrations you choose to connect:",
          ],
          bullets: [
            "Amazon Web Services: hosting, file storage, and content delivery",
            "Vercel: hosting for the website and web app",
            "Stripe: payments and billing",
            "Resend: sign-in and invitation emails",
            "PostHog: product analytics and crash reports",
            "Google: sign-in, if you choose Sign in with Google",
            "Large language model providers: the AI features described above",
            "Integrations you connect, such as Slack, Lark, DingTalk, WeCom, Telegram, GitHub, GitLab, or apps connected through Composio: the data you choose to exchange with them, which is also subject to their own terms",
          ],
        },
        {
          heading: "Where information is stored",
          paragraphs: [
            "Stellarsue Cloud is hosted on Amazon Web Services and Vercel. We and our service providers may process your information in the United States and other countries. Wherever it is processed, we protect it as described in this policy.",
          ],
        },
        {
          heading: "How long we keep information",
          paragraphs: [
            "We keep account information and workspace content for as long as your account or workspace exists. When a workspace owner deletes a workspace, its issues, comments, and other content are removed from Stellarsue Cloud, though backups we keep for recovery may still contain copies for a period afterwards. To have files uploaded to a deleted workspace erased from our file storage, email [support@multica.ai](mailto:support@multica.ai). We keep billing records for as long as accounting and tax rules require, and product analytics, crash reports, Contact Sales inquiries, and feedback for as long as they are useful for supporting you and improving Stellarsue. We delete inquiries and feedback on request.",
          ],
        },
        {
          heading: "Your choices and rights",
          paragraphs: [
            "Depending on where you live, you may have the right to access, correct, delete, or export your personal information; to object to or restrict certain processing; to withdraw consent you have given, such as for marketing messages; and to complain to your local data protection authority. You can update your profile in Stellarsue at any time and delete a workspace you own from its settings. For anything else, including deleting your account, email [support@multica.ai](mailto:support@multica.ai). We will respond within 30 days.",
          ],
        },
        {
          heading: "Security",
          paragraphs: [
            "We protect your information with encryption in transit, access controls, and encrypted storage for integration credentials. No system is perfectly secure, so please contact us right away if you believe your account has been compromised.",
          ],
        },
        {
          heading: "Children",
          paragraphs: [
            "Stellarsue is not directed to children under 16, and we do not knowingly collect their personal information.",
          ],
        },
        {
          heading: "Changes to this policy",
          paragraphs: [
            "We may update this policy from time to time. We will post the new version on this page and update the date at the top. If a change is significant, we will let you know before it takes effect.",
          ],
        },
        {
          heading: "Contact us",
          paragraphs: [
            "Stellarsue is operated by Index Labs (Hong Kong) Limited, which is responsible for your personal information. For privacy questions or requests, email [support@multica.ai](mailto:support@multica.ai).",
          ],
        },
      ],
    },
  };
}
