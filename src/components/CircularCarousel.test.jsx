import { act, render, screen } from '@testing-library/react';
import CircularCarousel from './CircularCarousel';

const cards = [
  { title: '500+ Youth Empowered', content: <span>500+</span> },
  { title: '50+ Partner Organizations', content: <span>50+</span> }
];

describe('CircularCarousel', () => {
  test('renders content cards without needing a photo', async () => {
    render(<CircularCarousel items={cards} intro="none" autoplay="off" />);
    // The ring marks itself ready once the (empty) preload settles, which
    // happens in a microtask - flush it inside act so the test stays quiet.
    await act(async () => {
      await Promise.resolve();
    });

    // The ring announces each card by its title, and the label is what a
    // screen reader hears as it turns.
    expect(screen.getByLabelText('500+ Youth Empowered, 1 of 2')).toBeInTheDocument();
    expect(screen.getByLabelText('50+ Partner Organizations, 2 of 2')).toBeInTheDocument();

    // A content card draws no <img> at all - there is no source to draw.
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });

  test('renders an empty region rather than dividing by zero', async () => {
    render(<CircularCarousel items={[]} />);
    await act(async () => {
      await Promise.resolve();
    });

    const region = screen.getByRole('region');
    expect(region).toHaveClass('circular-carousel');
    expect(region).toBeEmptyDOMElement();
  });

  test('never reaches a third party when no items are passed', async () => {
    render(<CircularCarousel />);
    await act(async () => {
      await Promise.resolve();
    });

    // The supplied component shipped with ten Unsplash photos; departure 2
    // removed them, so the default is an empty ring and no request.
    expect(screen.queryAllByRole('img')).toHaveLength(0);
  });
});
