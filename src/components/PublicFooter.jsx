import { Link } from 'react-router-dom';
import hytLogo from '../assets/HYT.png';
import './PublicFooter.css';
import './Logo.css';

export function PublicFooter() {
  const handleLinkClick = () => {
    window.scrollTo(0, 0);
  };

  return (
    <footer className="public-footer">
      <div className="container">
        <div className="footer-content">
          <div className="footer-section">
            <div className="footer-logo">
              <img src={hytLogo} alt="HYT Foundation" className="footer-logo-image" />
            </div>
            <p className="footer-tagline">Bringing the Next Generation Forward</p>
            <p className="footer-description">
              Empowering youth through programs, opportunities, and community development.
            </p>
          </div>

          <div className="footer-section">
            <h2 className="footer-title">Quick Links</h2>
            <ul className="footer-links">
              <li><Link to="/about" onClick={handleLinkClick}>About Us</Link></li>
              <li><Link to="/programs" onClick={handleLinkClick}>Programs</Link></li>
              <li><Link to="/events" onClick={handleLinkClick}>Events</Link></li>
              <li><Link to="/opportunities" onClick={handleLinkClick}>Opportunities</Link></li>
              <li><Link to="/impact" onClick={handleLinkClick}>Our Impact</Link></li>
            </ul>
          </div>

          <div className="footer-section">
            <h2 className="footer-title">Get Started</h2>
            <ul className="footer-links">
              <li><Link to="/register" onClick={handleLinkClick}>Create Account</Link></li>
              <li><Link to="/login" onClick={handleLinkClick}>Login</Link></li>
              <li><Link to="/contact" onClick={handleLinkClick}>Contact Us</Link></li>
            </ul>
          </div>

          <div className="footer-section">
            <h2 className="footer-title">Contact</h2>
            <ul className="footer-links">
              <li>Email: talent.dreamacademy@gmail.com</li>
              <li>Phone: +63 2 1234 5678</li>
              <li>
                Address:
                <br />
                HYT Building — 55 Natividad St., San Francisco del Monte, Brgy.
                Paltok, Quezon City
                <br />
                Atlanta San Juan Building — Suite 1004 Atlanta Center, 31
                Annapolis St., Greenhills, 1502 San Juan City
              </li>
            </ul>
          </div>
        </div>

        <div className="footer-bottom">
          <p>&copy; {new Date().getFullYear()} Helping Youth Transcend Foundation Inc. All rights reserved.</p>
        </div>
      </div>
    </footer>
  );
}
