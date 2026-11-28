import { Mail, MapPin, Phone } from 'lucide-react';
import { Link } from 'react-router-dom';
import { InstallPWAButton } from './InstallPWAButton';

export function Footer() {
  return (
    <footer className="bg-[#173B57] text-white/85 border-t border-[#172B3A]">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-12">
        <div className="grid grid-cols-1 md:grid-cols-4 gap-8 pb-10 border-b border-white/15">
          <div className="md:col-span-2">
            <div className="inline-flex items-center gap-2.5 mb-3">
              <svg
                width="26"
                height="26"
                viewBox="0 0 32 32"
                fill="none"
                aria-hidden="true"
                className="shrink-0"
              >
                <rect width="32" height="32" rx="8" fill="#168C83" />
                <path
                  d="M7 16.5L16 9L25 16.5"
                  stroke="#F4A340"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <path
                  d="M10.5 15V23.5H21.5V15"
                  stroke="#FFFFFF"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
              <span className="font-display font-bold text-lg text-white">Gram Seva</span>
            </div>
            <p className="text-sm text-white/75 max-w-md leading-relaxed">
              Village Issues Reporting and Management System connecting rural residents directly with Gram Panchayat departments for faster, accountable resolution of local infrastructure and civic concerns.
            </p>
            <InstallPWAButton variant="footer" />
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-3">Quick Links</h3>
            <ul className="space-y-2 text-sm text-white/75">
              <li>
                <Link to="/" className="hover:text-[#F4A340] transition-colors">
                  Home
                </Link>
              </li>
              <li>
                <Link to="/file-complaint" className="hover:text-[#F4A340] transition-colors">
                  File a Complaint
                </Link>
              </li>
              <li>
                <Link to="/track" className="hover:text-[#F4A340] transition-colors">
                  Track Complaint Status
                </Link>
              </li>
              <li>
                <Link to="/admin" className="hover:text-[#F4A340] transition-colors">
                  Administrator Dashboard
                </Link>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="font-display text-sm font-semibold text-white mb-3">Panchayat Helpdesk</h3>
            <ul className="space-y-2.5 text-sm text-white/75">
              <li className="flex items-start gap-2">
                <MapPin className="w-4 h-4 text-[#F4A340] shrink-0 mt-0.5" aria-hidden="true" />
                <span>Gram Panchayat Bhawan, Block Civic Centre</span>
              </li>
              <li className="flex items-center gap-2">
                <Phone className="w-4 h-4 text-[#F4A340] shrink-0" aria-hidden="true" />
                <span className="tabular-nums">+91 1800-233-4510</span>
              </li>
              <li className="flex items-center gap-2">
                <Mail className="w-4 h-4 text-[#F4A340] shrink-0" aria-hidden="true" />
                <span>helpdesk@gramseva.org</span>
              </li>
            </ul>
          </div>
        </div>

        <div className="pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-white/65">
          <p>© {new Date().getFullYear()} Gram Seva Civic Portal. Serving transparent village governance.</p>
          <p>Mon – Sat · 09:00 AM to 06:00 PM Citizen Desk</p>
        </div>
      </div>
    </footer>
  );
}
