import { Card } from './Card';
import './ImpactContent.css';

/**
 * Impact Stories and Our Reach - the two halves of the old Our Impact page
 * that survived when the page was retired.
 *
 * The page itself is gone: it opened on a hero, then "By the Numbers", and only
 * then reached anything a visitor could read. The figures ring went with it.
 * What was left is these two blocks, which now close the Home page directly
 * under Dream Academy - the same two headings, the same three stories, the same
 * three reach cards, unchanged.
 *
 * Copy lives in data, not in the markup, so the two grids stay readable and a
 * card cannot silently lose its author while the others keep theirs.
 *
 * Section classes are deliberately the ones the old page used. `.section` is
 * defined in Home.css and `.section.bg-white` is a white-to-grey gradient, so
 * the first block picks up exactly where Dream Academy's white floor ends and
 * the second settles onto the page background before the footer.
 */

const STORIES = [
  {
    initials: 'CJ',
    name: 'Christian Jay',
    role: 'BSIT Student',
    text:
      'The IT internship program helped me gain real-world experience and build ' +
      'my professional network. It was instrumental in landing my first job ' +
      'after graduation.'
  },
  {
    initials: 'MR',
    name: 'Maria Rodriguez',
    role: 'Youth Leader',
    text:
      "HYT Foundation's leadership program transformed my perspective and gave " +
      'me the confidence to start my own community project. I\'m now helping ' +
      'other youth in my barangay.'
  },
  {
    initials: 'JS',
    name: 'Juan Santos',
    role: 'Program Graduate',
    text:
      'The skills training workshops were exactly what I needed. The platform ' +
      'made it easy to track my progress and stay motivated throughout the ' +
      'program.'
  }
];

const REACH = [
  {
    title: 'Youth Development',
    text:
      'Through comprehensive programs spanning the 8 HYT thrusts, we\'ve ' +
      'supported hundreds of young Filipinos in discovering their potential ' +
      'and building their futures.'
  },
  {
    title: 'Partner Network',
    text:
      'Our growing network of partner organizations, schools, and companies ' +
      'provides diverse opportunities for youth across different sectors and ' +
      'industries.'
  },
  {
    title: 'Community Impact',
    text:
      'Beyond individual development, our programs create ripple effects in ' +
      'communities as empowered youth become agents of positive change.'
  }
];

export function ImpactContent() {
  return (
    <div className="impact-content" id="our-impact">
      <section className="section bg-white">
        <div className="container">
          <div className="section-header">
            <h2 className="section-title">Impact Stories</h2>
            <p className="section-subtitle">Real stories from our community</p>
          </div>

          <div className="stories-grid">
            {STORIES.map((story) => (
              <Card className="story-card" key={story.name}>
                <div className="story-quote" aria-hidden="true">"</div>
                <p className="story-text">{story.text}</p>
                <div className="story-author">
                  <div className="author-avatar" aria-hidden="true">
                    {story.initials}
                  </div>
                  <div>
                    <div className="author-name">{story.name}</div>
                    <div className="author-title">{story.role}</div>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-header">
            <h2 className="section-title">Our Reach</h2>
          </div>

          <div className="reach-content">
            {REACH.map((item) => (
              <Card className="reach-card" key={item.title}>
                <h3 className="reach-title">{item.title}</h3>
                <p className="reach-text">{item.text}</p>
              </Card>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}

export default ImpactContent;
