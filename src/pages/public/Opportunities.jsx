import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { EmptyState } from '../../components/EmptyState';
import { Badge } from '../../components/Badge';
import { Icon } from '../../components/icons';
import { HYT_THRUSTS } from '../../utils/helpers';
import { isAdminRole } from '../../utils/roleTerms';
import { isEventActive, getEventSlotState } from '../../services/supabaseService';
import './Opportunities.css';

export function Opportunities() {
  const { state } = useApp();
  const { opportunities } = state;
  const navigate = useNavigate();

  /* The card's button promises "& Apply"; an admin never applies, so for them
     it only offers the details. */
  const isAdmin = isAdminRole(state.currentUser?.role);

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedThrust, setSelectedThrust] = useState('');

  const publishedOpportunities = opportunities.filter((opportunity) =>
    String(opportunity.status).toLowerCase() === 'published' && isEventActive(opportunity)
  );

  const filteredOpportunities = publishedOpportunities.filter(opp => {
    const matchesSearch = String(opp.title || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         String(opp.organization || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         String(opp.description || '').toLowerCase().includes(searchTerm.toLowerCase());
    const thrusts = Array.isArray(opp.thrusts) ? opp.thrusts : [];
    const matchesThrust = !selectedThrust || thrusts.includes(selectedThrust);

    return matchesSearch && matchesThrust;
  });

  return (
    <div className="opportunities-page">
      <section className="page-hero">
        <div className="container">
          <h1 className="page-title">OJT Postings</h1>
          <p className="page-subtitle">
            Explore OJT placements and training opportunities with our partner organisations
          </p>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="filters-section">
            {/* Placeholder-only by design, so the accessible name is explicit -
                a placeholder is not one. */}
            <Input
              placeholder="Search opportunities..."
              aria-label="Search OJT postings"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <Select
              placeholder="All Thrusts"
              aria-label="Filter by thrust"
              value={selectedThrust}
              onChange={(e) => setSelectedThrust(e.target.value)}
              options={HYT_THRUSTS}
            />
          </div>

          {filteredOpportunities.length > 0 ? (
            <div className="opportunities-grid">
              {filteredOpportunities.map((opp) => {
                const slots = getEventSlotState(opp);
                return (
                  <Card
                    key={opp.id}
                    clickable
                    role="button"
                    tabIndex={0}
                    aria-label={`View details for ${opp.title}`}
                    onClick={() => navigate(`/opportunities/${opp.id}`)}
                    onKeyDown={(event) => {
                      if (event.key === 'Enter' || event.key === ' ') {
                        event.preventDefault();
                        navigate(`/opportunities/${opp.id}`);
                      }
                    }}
                    className="opportunity-card reveal-card posting-card-clickable"
                  >
                    {/* Same clip-path circle reveal as the Home rails. */}
                    <span className="reveal-wipe" aria-hidden="true" />
                    <div className="opportunity-header">
                      <Badge color="blue">{opp.category}</Badge>
                      <Badge color={slots.isFull ? 'red' : 'green'}>
                        {slots.isFull ? 'Full' : `${slots.available} slots`}
                      </Badge>
                    </div>
                    {/* h2, not h3: the cards are the page's content and there is
                        no section heading between them and the page title, so an
                        h3 left the outline skipping a level. */}
                    <h2 className="opportunity-title">{opp.title}</h2>
                    <p className="opportunity-org">{opp.organization}</p>
                    <p className="opportunity-description">
                      {String(opp.description || '').substring(0, 120)}{opp.description?.length > 120 ? '...' : ''}
                    </p>
                    <div className="opportunity-meta">
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="pin" size={15} /></span>
                        <span>{opp.location}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="clock" size={15} /></span>
                        <span>{opp.requiredHours} hours</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="briefcase" size={15} /></span>
                        <span>{opp.setup}</span>
                      </div>
                    </div>
                    <div className="opportunity-thrusts">
                      {(Array.isArray(opp.thrusts) ? opp.thrusts : []).slice(0, 3).map((thrust, idx) => (
                        <span key={idx} className="thrust-tag">{thrust}</span>
                      ))}
                    </div>
                    {/* No button here on purpose. The whole card is the
                        interactive element, so a nested control would be a
                        second, competing click target - and a full-width button
                        inside a card reads as a bar, not an action. The affordance
                        is the card's hover/focus state. */}
                    <span className="card-cta" aria-hidden="true">
                      {isAdmin ? 'View details' : 'View details and apply'}
                      <span className="card-cta-arrow">&#8594;</span>
                    </span>
                  </Card>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="target"
              title="No OJT Postings Found"
              headingLevel={2}
              message="Try adjusting your filters or search terms"
            />
          )}
        </div>
      </section>
    </div>
  );
}
