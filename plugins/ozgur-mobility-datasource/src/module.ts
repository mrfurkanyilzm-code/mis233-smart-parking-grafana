import { DataSourcePlugin } from '@grafana/data';
import { DataSource } from './datasource';
import { ConfigEditor } from './components/ConfigEditor';
import { QueryEditor } from './components/QueryEditor';
import { MobilityQuery, MobilityDataSourceOptions } from './types';

export const plugin = new DataSourcePlugin<DataSource, MobilityQuery, MobilityDataSourceOptions>(DataSource)
  .setConfigEditor(ConfigEditor)
  .setQueryEditor(QueryEditor);
