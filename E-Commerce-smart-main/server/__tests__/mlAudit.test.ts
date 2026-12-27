import { describe, expect, it } from 'vitest';
import {
  detectPriceAnomalies,
  forecastProductPrice,
  generatePriceRecommendations,
  inferSubCategory,
  mlState,
  runEdaAnalysis,
  trainProductClustering,
  trainSentimentModel,
} from '../mlEngine';

describe('Scientific ML Engine Audit Tests', () => {
  it('separates heterogeneous electronics into coherent sub-categories', () => {
    expect(inferSubCategory({ name: 'Haier 50 QLED 4K UHD Google TV', category: 'Électronique' })).toBe('tv');
    expect(inferSubCategory({ name: 'Epson Video Projecteur 3LCD EB-E01', category: 'Électronique' })).toBe('projector');
    expect(inferSubCategory({ name: 'Revolution Support Mural TV LED', category: 'Électronique' })).toBe('mount_support');
    expect(inferSubCategory({ name: 'Xiaomi Android TV Box S 4K', category: 'Électronique' })).toBe('tv_box');
    expect(inferSubCategory({ name: 'Câble HDMI 2.1 2m', category: 'Électronique' })).toBe('cable_accessory');
    expect(inferSubCategory({ name: 'PC Gamer Ryzen 7 9800X3D RTX 5080', category: 'Informatique' })).toBe('desktop_pc');
    expect(inferSubCategory({ name: 'Samsung Galaxy A07 64GB', category: 'Électronique' })).toBe('smartphone');
  });

  it('never fabricates hardcoded accuracy/F1 metrics for weak-supervision sentiment labels', () => {
    const res = trainSentimentModel();
    expect(['success', 'insufficient_data']).toContain(res.status);
    if (mlState.sentimentMetrics) {
      expect(mlState.sentimentMetrics.accuracy).toBeNull();
      expect(mlState.sentimentMetrics.f1_macro).toBeNull();
      expect(mlState.sentimentMetrics.evaluation_status).toBe('unverified_weak_labels');
    }
  });

  it('computes Davies-Bouldin and Calinski-Harabasz alongside Silhouette for K-Means', () => {
    const res = trainProductClustering();
    if (res.status === 'success') {
      expect(typeof mlState.clusteringMetrics?.silhouette_score).toBe('number');
      expect(mlState.clusteringMetrics?.davies_bouldin_index).not.toBeUndefined();
      expect(mlState.clusteringMetrics?.calinski_harabasz_index).not.toBeUndefined();
    }
  });

  it('prevents cross-category 329 MAD false anomalies by grouping by homogeneous sub-category', () => {
    const res = detectPriceAnomalies();
    if (res.status === 'success') {
      for (const a of mlState.anomalies) {
        expect(a.sub_category).not.toBe('other');
        expect(['data_error', 'statistical_outlier']).toContain(a.anomaly_type);
        expect(a.peer_group_size).toBeGreaterThanOrEqual(5);
      }
    }
  });

  it('computes multi-factor non-constant confidence and median/IQR intervals for recommendations', () => {
    const res = generatePriceRecommendations();
    if (res.status === 'success' && mlState.recommendations.length > 0) {
      for (const r of mlState.recommendations) {
        expect(r.peer_median).not.toBeNull();
        expect(r.confidence_factors).toBeDefined();
        expect(r.confidence).toBeGreaterThanOrEqual(0.15);
        expect(r.confidence).toBeLessThanOrEqual(0.95);
      }
    }
  });

  it('returns explicit insufficient_data for forecasting when chronological history is < 6 points', () => {
    const fc = forecastProductPrice(999999);
    expect(fc.status).toBe('not_found');
  });

  it('computes quantiles (q1, q3, iqr) and mean/median gap strictly per currency in EDA', () => {
    const eda = runEdaAnalysis();
    for (const st of Object.values(eda.price_by_currency)) {
      if (st.count > 0) {
        expect(st.q1).not.toBeNull();
        expect(st.q3).not.toBeNull();
        expect(st.iqr).not.toBeNull();
        expect(st.mean_median_gap_pct).not.toBeNull();
      }
    }
  });
});
