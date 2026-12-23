// Stands in for ArcGIS and TAK Server, so the demo needs no account and changes nothing.
// Every name, place and item is made up. Loaded before the plugin.
(() => {
  const POINTS = 'https://demo.arcgis.com/demo/arcgis/rest/services/Search_Teams/FeatureServer/0';
  const AREAS = 'https://demo.arcgis.com/demo/arcgis/rest/services/Search_Areas/FeatureServer/0';
  const symbol = (style, color) => ({ type: 'esriSMS', style, color, size: 11, outline: { color: [255, 255, 255, 255], width: 1 } });
  const fill = (color) => ({ type: 'esriSFS', style: 'esriSFSSolid', color: [...color, 80], outline: { type: 'esriSLS', style: 'esriSLSSolid', color: [...color, 255], width: 2 } });
  const text = (name, alias, length = 100) => ({ name, alias, type: 'esriFieldTypeString', length, editable: true });
  const id = { name: 'OBJECTID', alias: 'OBJECTID', type: 'esriFieldTypeOID', editable: false };
  const ring = (x, y, w, h) => ({ rings: [[[x, y], [x, y + h], [x + w, y + h], [x + w, y], [x, y]]] });
  const layers = {
    [POINTS]: {
      info: {
        name: 'Search Teams', geometryType: 'esriGeometryPoint', objectIdField: 'OBJECTID', displayField: 'NAME', maxRecordCount: 1000,
        capabilities: 'Create,Delete,Query,Update,Editing', advancedQueryCapabilities: { supportsPagination: true },
        fields: [id, text('NAME', 'Name'), { ...text('STATUS', 'Status'), domain: { type: 'codedValue', codedValues: [{ code: 'A', name: 'Available' }, { code: 'B', name: 'Busy' }, { code: 'X', name: 'Out of service' }] } },
          { name: 'PEOPLE', alias: 'People', type: 'esriFieldTypeInteger', editable: true }, { name: 'CHECKED', alias: 'Last check-in', type: 'esriFieldTypeDate', editable: true },
          text('NOTES', 'Notes', 1000), text('uid', 'UID'), text('tak_callsign', 'TAK callsign'), text('cot_type', 'CoT type'), text('raw_cot_xml', 'Raw CoT', 32000),
          { name: 'latitude', alias: 'Latitude', type: 'esriFieldTypeDouble', editable: true }, { name: 'longitude', alias: 'Longitude', type: 'esriFieldTypeDouble', editable: true }],
        drawingInfo: { renderer: { type: 'uniqueValue', field1: 'STATUS', defaultSymbol: symbol('esriSMSCircle', [120, 120, 120, 255]), uniqueValueInfos: [
          { value: 'A', symbol: symbol('esriSMSCircle', [34, 197, 94, 255]) }, { value: 'B', symbol: symbol('esriSMSSquare', [245, 158, 11, 255]) }, { value: 'X', symbol: symbol('esriSMSX', [239, 68, 68, 255]) }] } },
      },
      rows: [['Team 1', 'A', 4, -89.65, 39.80], ['Team 2', 'B', 5, -89.60, 39.82], ['Team 3', 'X', 0, -89.70, 39.77], ['Dog team', 'B', 2, -89.62, 39.76]]
        .map(([NAME, STATUS, PEOPLE, x, y], i) => ({ attributes: { OBJECTID: i + 1, NAME, STATUS, PEOPLE, CHECKED: Date.UTC(2026, 5, 1, 14, i * 7) }, geometry: { x, y } })),
    },
    [AREAS]: {
      info: {
        name: 'Search Areas', geometryType: 'esriGeometryPolygon', objectIdField: 'OBJECTID', displayField: 'NAME', maxRecordCount: 1000,
        capabilities: 'Query,Update', advancedQueryCapabilities: { supportsPagination: true }, fields: [id, text('NAME', 'Name'), text('DONE', 'Searched')],
        drawingInfo: { renderer: { type: 'uniqueValue', field1: 'DONE', defaultSymbol: fill([59, 130, 246]), uniqueValueInfos: [{ value: 'Yes', symbol: fill([34, 197, 94]) }] } },
      },
      rows: [['Area A', 'Yes', ring(-89.72, 39.79, 0.08, 0.05)], ['Area B', 'No', ring(-89.63, 39.79, 0.07, 0.05)], ['Area C', 'No', ring(-89.68, 39.74, 0.09, 0.04)]]
        .map(([NAME, DONE, geometry], i) => ({ attributes: { OBJECTID: i + 1, NAME, DONE }, geometry })),
    },
  };
  const item = (uid, callsign, type, lat, lon) => {
    const now = new Date().toISOString();
    return `<event version="2.0" uid="${uid}" type="${type}" how="m-g" time="${now}" start="${now}" stale="${now}">`
      + `<point lat="${lat}" lon="${lon}" hae="180" ce="5" le="9999999"/><detail><contact callsign="${callsign}"/><remarks>Made up</remarks></detail></event>`;
  };
  const json = (body) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

  const real = window.fetch;
  window.fetch = async (address, options = {}) => {
    const url = new URL(address, location.href);
    if (url.pathname === '/Marti/api/cot/sa' || url.pathname.endsWith('/Marti/api/cot/sa')) {
      return new Response(`<?xml version="1.0"?><events>${item('demo-1', 'DEMO TRUCK', 'a-f-G-E-V', 39.785, -89.64)}${item('demo-2', 'DEMO POINT', 'b-m-p-s-m', 39.81, -89.66)}</events>`);
    }
    if (url.pathname.endsWith('/sharing/rest/search')) {
      return json({ results: Object.entries(layers).map(([layer, { info }]) => ({ title: info.name, owner: 'demo', access: 'public', url: layer.replace(/\/0$/, ''), id: '' })) });
    }
    const service = Object.keys(layers).find((l) => url.href.startsWith(l.replace(/\/0$/, '')));
    if (!service) return real(address, options);
    const { info, rows } = layers[service];
    if (url.pathname.endsWith('/FeatureServer')) return json({ layers: [{ id: 0, name: info.name, geometryType: info.geometryType }] });
    if (url.pathname.endsWith('/query')) {
      const uid = url.searchParams.get('where')?.match(/^uid = '(.*)'$/)?.[1];
      return json({ spatialReference: { wkid: 4326 }, features: rows.filter((r) => uid === undefined || r.attributes.uid === uid) });
    }
    const form = new URLSearchParams(options.body);
    if (url.pathname.endsWith('/deleteFeatures')) {
      const mine = rows.filter((r) => form.get('where') === `uid = '${r.attributes.uid}'`);
      for (const row of mine) rows.splice(rows.indexOf(row), 1);
      return json({ deleteResults: mine.map((r) => ({ objectId: r.attributes.OBJECTID, success: true })) });
    }
    if (!url.pathname.endsWith('/applyEdits')) return json(info);
    const done = { success: true };
    if (form.has('adds')) {
      const [added] = JSON.parse(form.get('adds'));
      done.objectId = added.attributes.OBJECTID = Math.max(0, ...rows.map((r) => r.attributes.OBJECTID)) + 1;
      rows.push(added);
      return json({ addResults: [done] });
    }
    if (form.has('updates')) {
      const [change] = JSON.parse(form.get('updates'));
      const row = rows.find((r) => r.attributes.OBJECTID === change.attributes.OBJECTID);
      Object.assign(row.attributes, change.attributes);
      if (change.geometry) row.geometry = change.geometry;
      return json({ updateResults: [done] });
    }
    rows.splice(rows.findIndex((r) => String(r.attributes.OBJECTID) === form.get('deletes')), 1);
    return json({ deleteResults: [done] });
  };
  window.demoLayers = [POINTS, AREAS];
})();
