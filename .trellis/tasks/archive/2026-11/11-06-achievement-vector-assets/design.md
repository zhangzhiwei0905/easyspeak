# Resource-Only Release Design

Copy the selected concept's 21 SVG stickers and brand mark under a dated public
namespace. Use new dated PNG icon URLs in existing branding, HTML and PWA slots.
Keep legacy images and icon URLs available for older cached clients.

Only resource-selection metadata in achievementTiers and the accuracy visual
category selector change; no eligibility, progress, API or award logic changes.
Intermediate stages remain assets but do not add goals. Use the brand mark as
the comeback fallback, not a new award.

Build an isolated snapshot of the committed web tree with only allowlisted
resource-reference edits overlaid. The baseline dist entry matches the currently
live entry. Do not deploy the concurrent backend working tree, change shared
changelog/configuration, or rebuild/restart server containers.

Use existing release_web.py pack/prepare/activate and rollback, including its
live-target guard, old-resource retention and compatible rollback tree. API and
Settings version remain 0.3.6 for this resource hotfix. No native binary build
or launcher publication is included.
