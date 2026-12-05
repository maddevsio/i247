import { expect, it } from 'vitest';
import { previewOverrides, requirePreviewableSensors } from '../../src/schedules/schedule-preview-options.js';
import { sensorConfigSchema } from '../../src/config/sensor-config.js';
import { schedulingSchema } from '../../src/config/schedule-config.js';
import { configuration } from '../fixtures/config-fixture.js';

it('parses temporary durations only for the selected schedule', () => {
  expect([...previewOverrides(undefined, [])]).toEqual([]);
  expect([...previewOverrides('interval=30s, digestBudget=5s,sensors.delivery-waste.timeout=2s', ['delivery-waste'])]).toEqual([
    ['interval', 30000], ['digestBudget', 5000], ['sensors.delivery-waste.timeout', 2000],
  ]);
});

it('refuses ambiguous or invalid overrides', () => {
  const selected = ['delivery-waste'];
  const parse = (input: string) => previewOverrides(input, selected);
  expect(() => parse('interval=0s')).toThrow('Invalid preview override');
  expect(() => parse('interval=1s=2s')).toThrow('Invalid preview override');
  expect(() => parse('sensors.board.timeout=1s')).toThrow('Unknown preview override');
  expect(() => parse('interval=1s,interval=2s')).toThrow('Duplicate preview override');
});

it('allows known readers and refuses arbitrary enabled commands and unrecognized sensors', () => {
  const config = configuration();
  config.sensors = {
    'host-load': sensorConfigSchema.parse({ command: ['external'] }),
    disabled: sensorConfigSchema.parse({ enabled: false }),
  };
  expect(() => requirePreviewableSensors(config, ['board', 'disabled'])).not.toThrow();
  expect(() => requirePreviewableSensors(config, ['host-load'])).toThrow('Sensor host-load');
  expect(() => requirePreviewableSensors(config, ['unknown'])).toThrow('Sensor unknown');
});

it('refuses telemetry routed through a configured opaque scheduling executable', () => {
  const config = configuration();
  config.scheduling = schedulingSchema.parse({ command: ['wrapper'], schedules: {} });
  expect(() => requirePreviewableSensors(config, ['thread-observation'])).toThrow('trusted read-only');
  config.scheduling.command = ['t3'];
  expect(() => requirePreviewableSensors(config, ['thread-observation'])).not.toThrow();
});
