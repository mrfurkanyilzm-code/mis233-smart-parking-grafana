import { PanelPlugin } from '@grafana/data';
import { SimplePanel } from './components/SimplePanel';
export const plugin = new PanelPlugin<any>(SimplePanel).setPanelOptions((b) =>
  b.addTextInput({ path: 'developerName', name: 'Developer Signature Name', defaultValue: 'Muhammet Furkan Yılmaz' })
);
