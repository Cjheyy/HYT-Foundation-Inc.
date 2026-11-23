import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AttendancePhoto, AttendanceLocation, AttendancePhotoViewer } from './AttendanceEvidence';
import { getAttendancePhotoUrl } from '../services/supabaseService';

jest.mock('../services/supabaseService', () => ({
  getAttendancePhotoUrl: jest.fn()
}));

const OFFICE_PIN = { latitude: 14.6760, longitude: 121.0437 };

describe('AttendancePhoto', () => {
  beforeEach(() => {
    getAttendancePhotoUrl.mockReset();
  });

  it('says "No photo" when the row carries no path', () => {
    render(<AttendancePhoto path={null} />);
    expect(screen.getByText('No photo')).toBeInTheDocument();
    expect(getAttendancePhotoUrl).not.toHaveBeenCalled();
  });

  it('signs the stored path and shows the picture', async () => {
    getAttendancePhotoUrl.mockResolvedValue('https://example.test/signed.jpg');
    render(<AttendancePhoto path="user-1/in.jpg" label="Clock-in photo" />);

    const image = await screen.findByAltText('Clock-in photo');
    expect(image).toHaveAttribute('src', 'https://example.test/signed.jpg');
    expect(getAttendancePhotoUrl).toHaveBeenCalledWith('user-1/in.jpg');
  });

  it('opens the full photo when the thumbnail is pressed', async () => {
    getAttendancePhotoUrl.mockResolvedValue('https://example.test/signed.jpg');
    const onOpen = jest.fn();
    render(<AttendancePhoto path="user-1/in.jpg" label="Clock-in photo" onOpen={onOpen} />);

    await screen.findByAltText('Clock-in photo');
    await userEvent.click(screen.getByTitle('Open the full photo'));

    expect(onOpen).toHaveBeenCalledWith({
      url: 'https://example.test/signed.jpg',
      label: 'Clock-in photo'
    });
  });

  it('says "Unavailable" when the path cannot be signed', async () => {
    getAttendancePhotoUrl.mockResolvedValue(null);
    render(<AttendancePhoto path="user-1/in.jpg" />);
    await waitFor(() => expect(screen.getByText('Unavailable')).toBeInTheDocument());
  });
});

describe('AttendanceLocation', () => {
  it('says "Not recorded" when the row has neither a site nor coordinates', () => {
    render(<AttendanceLocation log={{ locationName: null, latitude: null, longitude: null }} />);
    expect(screen.getByText('Not recorded')).toBeInTheDocument();
  });

  it('shows the site the server matched', () => {
    render(<AttendanceLocation log={{ locationName: 'HYT Building', latitude: null, longitude: null }} />);
    expect(screen.getByText('HYT Building')).toBeInTheDocument();
  });

  it('does not plot an empty coordinate pair at 0,0', () => {
    // `Number('')` is 0, so a blank column must not be read as a real fix.
    render(<AttendanceLocation log={{ locationName: '', latitude: '', longitude: '' }} />);
    expect(screen.getByText('Not recorded')).toBeInTheDocument();
    expect(screen.queryByText(/from the pin/)).toBeNull();
  });

  it('reports the distance from the nearest office pin', () => {
    render(<AttendanceLocation log={{ ...OFFICE_PIN, locationName: '' }} />);
    expect(screen.getByText(/from the pin/)).toBeInTheDocument();
  });
});

describe('AttendancePhotoViewer', () => {
  it('renders nothing without a photo', () => {
    const { container } = render(<AttendancePhotoViewer photo={null} onClose={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the photo and closes on Escape', async () => {
    const onClose = jest.fn();
    render(<AttendancePhotoViewer photo={{ url: 'https://example.test/a.jpg', label: 'Clock-out photo' }} onClose={onClose} />);

    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByAltText('Clock-out photo')).toBeInTheDocument();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalled();
  });
});
