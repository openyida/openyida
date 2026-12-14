import React from 'react';
import AnalysisContent from './analysis-content';
import './analysis-card.css';

/** One host owns one card's query state; reusable content receives its live analysis context. */
export default function WorkspaceAnalysisCard({ nativeCardCode, query, drillDimensions, title = '数据分析' }) {
  const Host = window.__VcDeepYidaUtils__?.YidaAnalysisCard;
  if (!Host) return <p role="alert">分析卡片组件不可用，请确认当前环境已提供此能力。</p>;
  if (Boolean(nativeCardCode) === Boolean(query)) {
    return <p role="alert">请配置一个已发布卡片或一份独立查询。</p>;
  }
  // A native CARD keeps its own authored content and report configuration. Never copy it into an entry binding.
  return <Host cardCode={nativeCardCode} query={query} drillDimensions={drillDimensions} title={title}
    renderContent={analysis => <AnalysisContent analysis={analysis} />} />;
}
