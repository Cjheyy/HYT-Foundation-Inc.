import CircularCarousel from '../../components/CircularCarousel';
import { Card } from '../../components/Card';
import './Impact.css';

export function Impact() {
  const stats = [
    { value: '500+', label: 'Youth Empowered', icon: '👥' },
    { value: '50+', label: 'Partner Organizations', icon: '🤝' },
    { value: '100+', label: 'Opportunities Created', icon: '' },
    { value: '95%', label: 'Completion Rate', icon: '✓' },
    { value: '50,000+', label: 'Training Hours', icon: '' },
    { value: '20+', label: 'Communities Reached', icon: '🌍' }
  ];

  // The ring turns with the figures themselves rather than with photographs:
  // the numbers are the section. Each card is a live DOM node, which is why the
  // carousel is asked for `curve={0}` - the bend is built from eight slices of
  // an image, and a slice of a number is not a number.
  //
  // `title` is what the ring announces to a screen reader for each card.
  const cards = stats.map(stat => ({
    title: `${stat.value} ${stat.label}`,
    content: (
      <div className="impact-stat">
        {/* Two of the six have no icon in the data. Rendering nothing lets the
            number sit centred in those cards, as it does in the reference. */}
        {stat.icon ? (
          <span className="impact-stat__icon" aria-hidden="true">{stat.icon}</span>
        ) : null}
        <span className="impact-stat__value">{stat.value}</span>
        <span className="impact-stat__label">{stat.label}</span>
      </div>
    )
  }));

  return (
    <div className="impact-page">
      <section className="page-hero">
        <div className="container">
          <h1 className="page-title">Our Impact</h1>
          <p className="page-subtitle">
            Making a difference in the lives of Filipino youth
          </p>
        </div>
      </section>

      <section className="section impact-showcase">
        <div className="container">
          <div className="section-header">
            <h2 className="section-title">By the Numbers</h2>
            <p className="section-subtitle impact-showcase__hint">
              Drag the ring, or focus it and use the arrow keys
            </p>
          </div>

          <div className="impact-showcase__stage">
            <CircularCarousel
              items={cards}
              preset="cylinder"
              intro="rise"
              cardWidth={300}
              aspectRatio={1.4}
              gap={30}
              // No bend: the cards carry text, and the curve is made of image
              // slices. A flat tile is the only honest way to show a number.
              curve={0}
              // Step, not drift: drifting leaves the ring parked between two
              // cards, so the figures sit off-centre and are never quite still
              // enough to read. Step always settles on a card.
              autoplay="step"
              interval={5}
              speed={9}
              captions={false}
              cornerRadius={12}
              // The back of a card is a plain card, not a black one, so the
              // ring reads as paper rather than as glass.
              innerShade={1}
              // Cards fade into the band they sit on, not into black.
              fadeColor="var(--surface-alt)"
            />
          </div>

          {/* A six-card ring on a 390px screen projects each card to about
              130px, which is a 17px number over an 8px label. The ring cannot
              be made to fit - it always scales to its container - so under
              768px the same cards are laid out as a plain grid instead. */}
          <div className="impact-grid">
            {stats.map(stat => (
              <div key={stat.label} className="impact-stat">
                {stat.icon ? (
                  <span className="impact-stat__icon" aria-hidden="true">{stat.icon}</span>
                ) : null}
                <span className="impact-stat__value">{stat.value}</span>
                <span className="impact-stat__label">{stat.label}</span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="section bg-white">
        <div className="container">
          <div className="section-header">
            <h2 className="section-title">Impact Stories</h2>
            <p className="section-subtitle">Real stories from our community</p>
          </div>

          <div className="stories-grid">
            <Card className="story-card">
              <div className="story-quote">"</div>
              <p className="story-text">
                The IT internship program helped me gain real-world experience and build my professional network. 
                It was instrumental in landing my first job after graduation.
              </p>
              <div className="story-author">
                <div className="author-avatar">CJ</div>
                <div>
                  <div className="author-name">Christian Jay</div>
                  <div className="author-title">BSIT Student</div>
                </div>
              </div>
            </Card>

            <Card className="story-card">
              <div className="story-quote">"</div>
              <p className="story-text">
                HYT Foundation's leadership program transformed my perspective and gave me the confidence 
                to start my own community project. I'm now helping other youth in my barangay.
              </p>
              <div className="story-author">
                <div className="author-avatar">MR</div>
                <div>
                  <div className="author-name">Maria Rodriguez</div>
                  <div className="author-title">Youth Leader</div>
                </div>
              </div>
            </Card>

            <Card className="story-card">
              <div className="story-quote">"</div>
              <p className="story-text">
                The skills training workshops were exactly what I needed. The platform made it easy to track 
                my progress and stay motivated throughout the program.
              </p>
              <div className="story-author">
                <div className="author-avatar">JS</div>
                <div>
                  <div className="author-name">Juan Santos</div>
                  <div className="author-title">Program Graduate</div>
                </div>
              </div>
            </Card>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="section-header">
            <h2 className="section-title">Our Reach</h2>
          </div>

          <div className="reach-content">
            <Card className="reach-card">
              <h3 className="reach-title">Youth Development</h3>
              <p className="reach-text">
                Through comprehensive programs spanning the 8 HYT thrusts, we've supported hundreds of young 
                Filipinos in discovering their potential and building their futures.
              </p>
            </Card>

            <Card className="reach-card">
              <h3 className="reach-title">Partner Network</h3>
              <p className="reach-text">
                Our growing network of partner organizations, schools, and companies provides diverse opportunities 
                for youth across different sectors and industries.
              </p>
            </Card>

            <Card className="reach-card">
              <h3 className="reach-title">Community Impact</h3>
              <p className="reach-text">
                Beyond individual development, our programs create ripple effects in communities as empowered 
                youth become agents of positive change.
              </p>
            </Card>
          </div>
        </div>
      </section>
    </div>
  );
}
