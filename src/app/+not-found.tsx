import { Redirect } from 'expo-router';

// Unknown paths (e.g. when the web preview is hosted under another path) go to the start screen.
export default function NotFound() {
  return <Redirect href="/" />;
}
