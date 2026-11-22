import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApp } from '../../context/AppContext';
import { Card } from '../../components/Card';
import { Input } from '../../components/Input';
import { Select } from '../../components/Select';
import { EmptyState } from '../../components/EmptyState';
import { Badge } from '../../components/Badge';
import { Icon } from '../../components/icons';
import { PROGRAM_CATEGORIES, HYT_THRUSTS, getStatusColor } from '../../utils/helpers';
import { isEventActive, getEventSlotState } from '../../services/supabaseService';
import './Programs.css';

export function Programs() {
  const { state } = useApp();
  const { programs } = state;
  const navigate = useNavigate();

  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('');
  const [selectedThrust, setSelectedThrust] = useState('');

  const publishedPrograms = programs.filter((program) =>
    String(program.status).toLowerCase() === 'published' && isEventActive(program)
  );

  const filteredPrograms = publishedPrograms.filter(program => {
    const matchesSearch = String(program.title || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                         String(program.description || '').toLowerCase().includes(searchTerm.toLowerCase());
    const matchesCategory = !selectedCategory || program.category === selectedCategory;
    const thrusts = Array.isArray(program.thrusts) ? program.thrusts : [];
    const matchesThrust = !selectedThrust || thrusts.includes(selectedThrust);

    return matchesSearch && matchesCategory && matchesThrust;
  });

  return (
    <div className="programs-page">
      <section className="page-hero">
        <div className="container">
          <h1 className="page-title">Trainee Programs</h1>
          <p className="page-subtitle">
            Discover development programs designed to enhance your skills and capabilities
          </p>
        </div>
      </section>

      <section className="section">
        <div className="container">
          <div className="filters-section">
            {/* A placeholder is not an accessible name. These three controls
                have no visible label by design - the placeholder and the
                "All ..." text carry the meaning on screen - so they get one
                explicitly. */}
            <Input
              placeholder="Search programs..."
              aria-label="Search programs"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
            />
            <Select
              placeholder="All Categories"
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              options={PROGRAM_CATEGORIES}
            />
            <Select
              placeholder="All Thrusts"
              aria-label="Filter by thrust"
              value={selectedThrust}
              onChange={(e) => setSelectedThrust(e.target.value)}
              options={HYT_THRUSTS}
            />
          </div>

          {filteredPrograms.length > 0 ? (
            <div className="programs-grid">
              {filteredPrograms.map((program) => {
                const slots = getEventSlotState(program);
                return (
                  <Card
                    key={program.id}
                    clickable
                    onClick={() => navigate(`/programs/${program.id}`)}
                    className="program-card reveal-card"
                  >
                    {/* Same clip-path circle reveal as the Home rails. */}
                    <span className="reveal-wipe" aria-hidden="true" />
                    <div className="program-header">
                      {/* The slots pill beside this one is green (red when full), so the
                          status pill must never ALSO be green - two same-coloured pills
                          side by side read as one malformed lozenge rather than two
                          badges. Anything that resolves to green is shown in blue, which
                          is the tone the reference card uses for its leading pill. */}
                      <Badge color={getStatusColor(program.status) === 'green' ? 'blue' : undefined} status={program.status}>
                        {program.status}
                      </Badge>
                      <Badge color={slots.isFull ? 'red' : 'green'}>
                        {slots.isFull ? 'Full' : `${slots.available} slots remaining`}
                      </Badge>
                    </div>
                    {/* h2, not h3: the cards are the page's content and there is
                        no section heading between them and the page title, so an
                        h3 left the outline skipping a level. */}
                    <h2 className="program-title">{program.title}</h2>
                    <p className="program-description">
                      {String(program.description || '').substring(0, 150)}{program.description?.length > 150 ? '...' : ''}
                    </p>
                    <div className="program-meta">
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="book" size={15} /></span>
                        <span>{program.category}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="calendar" size={15} /></span>
                        <span>{program.schedule}</span>
                      </div>
                      <div className="meta-item">
                        <span className="meta-icon"><Icon name="pin" size={15} /></span>
                        <span>{program.location}</span>
                      </div>
                    </div>
                    <div className="program-thrusts">
                      {(Array.isArray(program.thrusts) ? program.thrusts : []).map((thrust, idx) => (
                        <span key={idx} className="thrust-tag">{thrust}</span>
                      ))}
                    </div>
                    {/* The card itself opens the programme, so there is no
                        button here. A full-width "View Details" inside a
                        clickable card is a second control for the same
                        destination - and a nested interactive element. The
                        `.program-cta` wrapper pins this line to the card foot
                        without stretching it into a bar. */}
                    <div className="program-cta">
                      <span className="card-cta" aria-hidden="true">
                        View details <span className="card-cta-arrow">&#8594;</span>
                      </span>
                    </div>
                  </Card>
                );
              })}
            </div>
          ) : (
            <EmptyState
              icon="book"
              title="No Programs Found"
              headingLevel={2}
              message="Try adjusting your filters or search terms"
            />
          )}
        </div>
      </section>
    </div>
  );
}
