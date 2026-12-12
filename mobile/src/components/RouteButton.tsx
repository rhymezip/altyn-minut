import { Linking } from 'react-native';
import { yandexRouteUrls, type RouteMode } from '../core/navigation';
import type { LatLng } from '../core/types';
import { useT } from '../i18n';
import { Btn } from './ui';

/** Opens the route in the Yandex Maps app, or on the Yandex website if the app is not installed. */
export function RouteButton({ from, to, mode = 'walk' }: { from: LatLng; to: LatLng; mode?: RouteMode }) {
  const { t } = useT();
  const open = () => {
    const { app, web } = yandexRouteUrls(from, to, mode);
    Linking.openURL(app).catch(() => Linking.openURL(web).catch(() => {}));
  };
  return <Btn label={t('route')} icon="navigation" variant="outline" onPress={open} />;
}
