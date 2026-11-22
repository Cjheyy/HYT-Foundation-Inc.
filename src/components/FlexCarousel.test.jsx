import { render, screen } from '@testing-library/react';
import FlexCarousel from './FlexCarousel';

const items = [
  { src: '/photos/alpha.jpg', title: 'Alpha', subtitle: '500+ youth', alt: 'Alpha photo' },
  { src: '/photos/beta.jpg', title: 'Beta', alt: 'Beta photo' }
];

// jsdom has no canvas backend at all, so `getContext` returns null and the
// component takes its no-WebGL branch. Stubbing it keeps jsdom from printing
// "Not implemented: HTMLCanvasElement.prototype.getContext" on every test.
let getContext;

beforeAll(() => {
  getContext = jest
    .spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue(null);
});

afterAll(() => {
  getContext.mockRestore();
});

describe('FlexCarousel', () => {
  test('falls back to a photo strip when there is no WebGL2 context', () => {
    render(<FlexCarousel items={items} />);

    const strip = screen.getByRole('list');
    expect(strip).toHaveClass('flex-carousel__fallback-row');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    // The photos keep their alt text and their titles - the strip is a
    // degraded view of the same content, not a placeholder.
    expect(screen.getByAltText('Alpha photo')).toHaveAttribute('src', '/photos/alpha.jpg');
    expect(screen.getByText('Alpha')).toBeInTheDocument();
    expect(screen.getByText('Beta')).toBeInTheDocument();
  });

  test('never reaches a third party when no items are passed', () => {
    render(<FlexCarousel />);

    // The supplied component shipped with Unsplash defaults; departure 2
    // removed them, so an empty call renders an empty stage and nothing else.
    expect(screen.queryAllByRole('img')).toHaveLength(0);
    expect(screen.queryByRole('list')).toBeNull();
  });
});
