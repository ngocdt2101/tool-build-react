import React, { useState, useMemo } from 'react';

const Dashboard = () => {
  // SECTION 1: STATE MANAGEMENT (Inputs)
  // =================================================================

  const [currentState, setCurrentState] = useState({
    unbrandedVolume: 265,
    unbrandedCPL: 1600.97,
    socialVolume: 98,
    socialCPL: 1141.10,
  });

  const [optimizationParams, setOptimizationParams] = useState({
    targetRPL: 1950,
    incrementalVolume: 250,
    unbrandedPercent: 27,
  });

  // Handlers to update state
  const updateCurrentMetric = (channel, field, value) => {
    setCurrentState(prev => ({ ...prev, [`${channel}${field}`]: value }));
  };
  const updateOptimizationParam = (field, value) => {
    setOptimizationParams(prev => ({ ...prev, [field]: value }));
  };


  // SECTION 2: DERIVED CALCULATIONS (Memoized for Performance)
  // =================================================================

  const results = useMemo(() => {
    // --- Step 1: Calculate Incremental & New Total Volumes ---
    const unbrandedIncVol = Math.round(optimizationParams.incrementalVolume * optimizationParams.unbrandedPercent / 100);
    const socialIncVol = optimizationParams.incrementalVolume - unbrandedIncVol;

    const unbrandedNewVol = currentState.unbrandedVolume + unbrandedIncVol;
    const socialNewVol = currentState.socialVolume + socialIncVol;

    // --- Step 2: Calculate Number of 50% Volume Increments ('n') ---
    const unbrandedN = unbrandedIncVol > 0 ? ((unbrandedNewVol / currentState.unbrandedVolume) - 1) / 0.5 : 0;
    const socialN = socialIncVol > 0 ? ((socialNewVol / currentState.socialVolume) - 1) / 0.5 : 0;

    // --- Step 3: Analytically Solve for Individual Scaling Factors 's_ub' and 's_s' ---
    const targetTotalIncCost = optimizationParams.incrementalVolume * optimizationParams.targetRPL;

    const calcSolverTerms = (cpl0, v0, vNew, n) => {
      if (n === 0) return { a: 0, b: 0 };
      const cost0 = v0 * cpl0;
      const a = vNew * cpl0 * n;
      const b = vNew * cpl0 * (1 - n) - cost0;
      return { a, b };
    };

    const ubTerms = calcSolverTerms(currentState.unbrandedCPL, currentState.unbrandedVolume, unbrandedNewVol, unbrandedN);
    const socialTerms = calcSolverTerms(currentState.socialCPL, currentState.socialVolume, socialNewVol, socialN);

    let s_ub = 1.0;
    let s_s = 1.0;

    if (unbrandedIncVol > 0 && socialIncVol > 0) {
      // Both channels have volume: Solve a 2-variable system assuming scaling difficulty is proportional to base CPL.
      const k = currentState.socialCPL / currentState.unbrandedCPL; // Proportionality constant
      // Solve for s_ub first: s_ub = (Target - B_total - A_s*(1-k)) / (A_ub + A_s*k)
      const numerator = targetTotalIncCost - (ubTerms.b + socialTerms.b + socialTerms.a * (1 - k));
      const denominator = ubTerms.a + socialTerms.a * k;
      s_ub = denominator !== 0 ? numerator / denominator : 1.0;
      // Then derive s_s: s_s = 1 + (s_ub - 1) * k
      s_s = 1 + (s_ub - 1) * k;
    } else if (unbrandedIncVol > 0) {
      // Only unbranded has volume: Solve for s_ub directly
      s_ub = ubTerms.a !== 0 ? (targetTotalIncCost - ubTerms.b) / ubTerms.a : 1.0;
    } else if (socialIncVol > 0) {
      // Only social has volume: Solve for s_s directly
      s_s = socialTerms.a !== 0 ? (targetTotalIncCost - socialTerms.b) / socialTerms.a : 1.0;
    }
    
    // --- Step 4: Calculate Final Costs & CPLs using solved factors ---
    const calcOutputs = (cpl0, v0, incVol, vNew, n, s) => {
      if (incVol === 0) return { incCost: 0, incCPL: 0, newAvgCPL: cpl0 };
      const newAvgCPL = cpl0 * (1 + (s - 1) * n);
      const incCost = (vNew * newAvgCPL) - (v0 * cpl0);
      const incCPL = incCost / incVol;
      return { incCost, incCPL, newAvgCPL };
    };
    const unbrandedOutput = calcOutputs(currentState.unbrandedCPL, currentState.unbrandedVolume, unbrandedIncVol, unbrandedNewVol, unbrandedN, s_ub);
    const socialOutput = calcOutputs(currentState.socialCPL, currentState.socialVolume, socialIncVol, socialNewVol, socialN, s_s);

    // --- Step 5: Generate Step-by-Step Breakdown ---
    const generateCalculationSteps = (cpl0, v0, incVol, s) => {
        if (incVol === 0) return [];
        const steps = [];
        const chunkSize = v0 * 0.5;
        const numFullChunks = Math.floor(incVol / chunkSize);
        let cumulativeVol = v0;
        let cumulativeCost = v0 * cpl0;

        for (let i = 1; i <= numFullChunks; i++) {
            const n = i;
            const newAvgCPL = cpl0 * (1 + (s - 1) * n);
            const newTotalVol = v0 + (i * chunkSize);
            const newTotalCost = newTotalVol * newAvgCPL;
            const addedLeads = newTotalVol - cumulativeVol;
            const addedCost = newTotalCost - cumulativeCost;
            steps.push({ label: `Step ${i} (+50%)`, addedLeads, newAvgCPL, addedCost, marginalCPL: addedCost / addedLeads });
            cumulativeVol = newTotalVol;
            cumulativeCost = newTotalCost;
        }

        const remainingLeads = incVol - (numFullChunks * chunkSize);
        if (remainingLeads > 0) {
            const finalN = ((v0 + incVol) / v0 - 1) / 0.5;
            const newAvgCPL = cpl0 * (1 + (s - 1) * finalN);
            const newTotalVol = v0 + incVol;
            const newTotalCost = newTotalVol * newAvgCPL;
            const addedLeads = newTotalVol - cumulativeVol;
            const addedCost = newTotalCost - cumulativeCost;
            const finalPercent = (((v0 + incVol) / v0 - 1) * 100) - (numFullChunks * 50);
            steps.push({ label: `Final Step (+${finalPercent.toFixed(1)}%)`, addedLeads, newAvgCPL, addedCost, marginalCPL: addedLeads > 0 ? addedCost / addedLeads : 0 });
        }
        return steps;
    };
    
    const totalIncCost = unbrandedOutput.incCost + socialOutput.incCost;
    
    return {
      unbranded: {
        scalingFactor: s_ub, incVol: unbrandedIncVol, volIncreasePercent: unbrandedN * 50, ...unbrandedOutput, steps: generateCalculationSteps(currentState.unbrandedCPL, currentState.unbrandedVolume, unbrandedIncVol, s_ub),
      },
      social: {
        scalingFactor: s_s, incVol: socialIncVol, volIncreasePercent: socialN * 50, ...socialOutput, steps: generateCalculationSteps(currentState.socialCPL, currentState.socialVolume, socialIncVol, s_s),
      },
      incrementalTotals: {
        volume: optimizationParams.incrementalVolume, cost: totalIncCost, cpl: optimizationParams.incrementalVolume > 0 ? totalIncCost / optimizationParams.incrementalVolume : 0,
      }
    };

  }, [currentState, optimizationParams]);


  // SECTION 3: DERIVED CURRENT STATE TOTALS
  const currentTotals = {
    volume: currentState.unbrandedVolume + currentState.socialVolume,
    cost: (currentState.unbrandedVolume * currentState.unbrandedCPL) + (currentState.socialVolume * currentState.socialCPL),
    cpl: ((currentState.unbrandedVolume * currentState.unbrandedCPL) + (currentState.socialVolume * currentState.socialCPL)) / (currentState.unbrandedVolume + currentState.socialVolume),
  };

  // SECTION 4: HELPER FUNCTIONS
  const formatCurrency = (value) => `$${Math.round(value).toLocaleString()}`;
  const formatNumber = (value) => Math.round(value).toLocaleString();
  const formatCPL = (value) => `$${Math.round(value)}`;

  return (
    <div className="p-4 max-w-7xl mx-auto bg-gray-50 font-sans">
      <h1 className="text-2xl font-bold mb-4 text-gray-800">MVA Lead Scaling Optimizer</h1>
      
      {/* --- CURRENT STATE --- */}
      <div className="bg-white rounded-lg shadow-md p-4 mb-4">
        <h2 className="text-lg font-bold mb-3 text-blue-700">📊 Current State (Monthly)</h2>
        <div className="grid grid-cols-3 gap-4">
          <div className="border rounded p-3 bg-blue-50">
            <h3 className="font-bold text-gray-700 mb-2">Paid Search - Unbranded</h3>
            <div className="space-y-2">
              <label className="text-sm font-medium text-gray-600 block">Volume (leads)
                <input type="number" value={currentState.unbrandedVolume} onChange={(e) => updateCurrentMetric('unbranded', 'Volume', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
              </label>
              <label className="text-sm font-medium text-gray-600 block">CPL ($)
                <input type="number" value={Math.round(currentState.unbrandedCPL)} onChange={(e) => updateCurrentMetric('unbranded', 'CPL', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
                 <p className="text-xs text-gray-500 mt-1">Cost = {formatCurrency(currentState.unbrandedVolume * currentState.unbrandedCPL)}</p>
              </label>
            </div>
          </div>
          <div className="border rounded p-3 bg-green-50">
            <h3 className="font-bold text-gray-700 mb-2">Paid Social</h3>
             <div className="space-y-2">
              <label className="text-sm font-medium text-gray-600 block">Volume (leads)
                <input type="number" value={currentState.socialVolume} onChange={(e) => updateCurrentMetric('social', 'Volume', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
              </label>
              <label className="text-sm font-medium text-gray-600 block">CPL ($)
                <input type="number" value={Math.round(currentState.socialCPL)} onChange={(e) => updateCurrentMetric('social', 'CPL', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
                 <p className="text-xs text-gray-500 mt-1">Cost = {formatCurrency(currentState.socialVolume * currentState.socialCPL)}</p>
              </label>
            </div>
          </div>
          <div className="border rounded p-3 bg-gray-100 flex flex-col justify-center">
            <h3 className="font-bold text-gray-700 mb-2">Current Totals</h3>
            <div className="space-y-1">
              <p className="text-base"><span className="text-gray-600">Volume:</span> <span className="font-bold">{currentTotals.volume}</span> leads</p>
              <p className="text-base"><span className="text-gray-600">Cost:</span> <span className="font-bold">{formatCurrency(currentTotals.cost)}</span></p>
              <p className="text-base"><span className="text-gray-600">Blended CPL:</span> <span className="font-bold">{formatCPL(currentTotals.cpl)}</span></p>
            </div>
          </div>
        </div>
      </div>
      
      {/* --- OPTIMIZATION PARAMETERS --- */}
      <div className="bg-white rounded-lg shadow-md p-4 mb-4">
        <h2 className="text-lg font-bold mb-3 text-purple-700">🎯 Optimization Parameters</h2>
        <div className="grid grid-cols-2 gap-4">
          <div>
            <h3 className="font-medium text-gray-700 mb-2">Target Break-Even RPL</h3>
            <label className="text-sm font-medium text-gray-600">Revenue Per Lead ($)
              <input type="number" value={optimizationParams.targetRPL} onChange={(e) => updateOptimizationParam('targetRPL', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
              <p className="text-xs text-gray-500 mt-1">The incremental CPL will match this value.</p>
            </label>
          </div>
          <div>
            <h3 className="font-medium text-gray-700 mb-2">Desired Incremental Volume</h3>
            <label className="text-sm font-medium text-gray-600">Total Additional Leads/Month
              <input type="number" value={optimizationParams.incrementalVolume} onChange={(e) => updateOptimizationParam('incrementalVolume', Number(e.target.value))} className="w-full mt-1 px-2 py-1 border rounded font-medium text-sm" />
            </label>
            <label className="text-sm font-medium text-gray-600 mt-2 block">Unbranded % of Incremental
              <input type="range" min="0" max="100" value={optimizationParams.unbrandedPercent} onChange={(e) => updateOptimizationParam('unbrandedPercent', Number(e.target.value))} className="w-full mt-1" />
              <div className="flex justify-between text-xs text-gray-600">
                <span>Unbranded: {optimizationParams.unbrandedPercent}%</span>
                <span>Social: {100 - optimizationParams.unbrandedPercent}%</span>
              </div>
            </label>
          </div>
        </div>
      </div>

      {/* --- REQUIRED SCALING FACTORS --- */}
      <div className="bg-orange-50 rounded-lg shadow-lg p-4 mb-4 border border-orange-200">
        <h2 className="text-lg font-bold mb-3 text-orange-700">⚙️ Required Scaling Factors for Break-Even</h2>
        <div className="grid grid-cols-2 gap-4">
            <div className="bg-white rounded p-3 border text-center">
                 <h4 className="font-medium text-gray-600 text-sm">Unbranded Scaling Factor</h4>
                 <p className="text-3xl font-bold text-blue-600 my-1">{results.unbranded.incVol > 0 ? results.unbranded.scalingFactor.toFixed(3) : 'N/A'}</p>
                 <p className="text-xs text-gray-600">per 50% volume increase</p>
                 <p className="text-xs text-gray-500 mt-1">Volume Increase: {results.unbranded.volIncreasePercent.toFixed(0)}%</p>
            </div>
            <div className="bg-white rounded p-3 border text-center">
                 <h4 className="font-medium text-gray-600 text-sm">Social Scaling Factor</h4>
                 <p className="text-3xl font-bold text-green-600 my-1">{results.social.incVol > 0 ? results.social.scalingFactor.toFixed(3) : 'N/A'}</p>
                 <p className="text-xs text-gray-600">per 50% volume increase</p>
                 <p className="text-xs text-gray-500 mt-1">Volume Increase: {results.social.volIncreasePercent.toFixed(0)}%</p>
            </div>
        </div>
      </div>
      
      {/* --- RESULTS --- */}
      <div className="bg-yellow-50 rounded-lg shadow-lg p-4 mb-4 border border-yellow-200">
        <h2 className="text-lg font-bold mb-3 text-yellow-800">📈 Incremental Volume at Break-Even</h2>
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded p-3 border text-center">
            <h4 className="font-medium text-gray-600 text-sm">Unbranded</h4>
            <p className="text-2xl font-bold text-blue-600 my-1">+{results.unbranded.incVol}</p>
            <p className="text-xs text-gray-600">leads @ {formatCPL(results.unbranded.incCPL)}</p>
            <p className="text-sm font-medium">{formatCurrency(results.unbranded.incCost)}</p>
          </div>
          <div className="bg-white rounded p-3 border text-center">
            <h4 className="font-medium text-gray-600 text-sm">Social</h4>
            <p className="text-2xl font-bold text-green-600 my-1">+{results.social.incVol}</p>
            <p className="text-xs text-gray-600">leads @ {formatCPL(results.social.incCPL)}</p>
            <p className="text-sm font-medium">{formatCurrency(results.social.incCost)}</p>
          </div>
          <div className="bg-white rounded p-3 border text-center ring-2 ring-yellow-500">
            <h4 className="font-medium text-gray-600 text-sm">Incremental Total</h4>
            <p className="text-2xl font-bold text-gray-800 my-1">+{results.incrementalTotals.volume}</p>
            <p className="text-xs text-gray-600">leads @ <span className="font-extrabold">{formatCPL(results.incrementalTotals.cpl)}</span></p>
            <p className="text-sm font-medium">{formatCurrency(results.incrementalTotals.cost)}</p>
          </div>
        </div>
      </div>

      {/* --- CALCULATION BREAKDOWN --- */}
      <div className="bg-white rounded-lg shadow-md p-4 mb-4">
        <h2 className="text-lg font-bold mb-3 text-gray-700">🧮 Calculation Breakdown</h2>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            {results.unbranded.incVol > 0 ? (
                <div>
                    <h3 className="font-semibold text-blue-700 mb-2 text-sm">Unbranded Search Breakdown</h3>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-gray-100 text-gray-600 uppercase text-xs">
                                <tr>
                                    <th className="py-1 px-2">Step</th>
                                    <th className="py-1 px-2 text-right">Added Leads</th>
                                    <th className="py-1 px-2 text-right">New Avg CPL</th>
                                    <th className="py-1 px-2 text-right">Added Cost</th>
                                    <th className="py-1 px-2 text-right font-bold">Marginal CPL</th>
                                </tr>
                            </thead>
                            <tbody>
                                {results.unbranded.steps.map((step, index) => (
                                    <tr key={index} className="border-b">
                                        <td className="py-1 px-2 whitespace-nowrap">{step.label}</td>
                                        <td className="py-1 px-2 text-right">{Math.round(step.addedLeads)}</td>
                                        <td className="py-1 px-2 text-right">{formatCPL(step.newAvgCPL)}</td>
                                        <td className="py-1 px-2 text-right">{formatCurrency(step.addedCost)}</td>
                                        <td className="py-1 px-2 text-right font-bold">{formatCPL(step.marginalCPL)}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="font-bold bg-blue-50">
                                 <tr>
                                    <td className="py-1 px-2">Total</td>
                                    <td className="py-1 px-2 text-right">{results.unbranded.incVol}</td>
                                    <td className="py-1 px-2 text-right">-</td>
                                    <td className="py-1 px-2 text-right">{formatCurrency(results.unbranded.incCost)}</td>
                                    <td className="py-1 px-2 text-right">{formatCPL(results.unbranded.incCPL)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            ) : <div></div>}
            {results.social.incVol > 0 ? (
                <div>
                    <h3 className="font-semibold text-green-700 mb-2 text-sm">Paid Social Breakdown</h3>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-gray-100 text-gray-600 uppercase text-xs">
                               <tr>
                                    <th className="py-1 px-2">Step</th>
                                    <th className="py-1 px-2 text-right">Added Leads</th>
                                    <th className="py-1 px-2 text-right">New Avg CPL</th>
                                    <th className="py-1 px-2 text-right">Added Cost</th>
                                    <th className="py-1 px-2 text-right font-bold">Marginal CPL</th>
                                </tr>
                            </thead>
                            <tbody>
                                 {results.social.steps.map((step, index) => (
                                    <tr key={index} className="border-b">
                                        <td className="py-1 px-2 whitespace-nowrap">{step.label}</td>
                                        <td className="py-1 px-2 text-right">{Math.round(step.addedLeads)}</td>
                                        <td className="py-1 px-2 text-right">{formatCPL(step.newAvgCPL)}</td>
                                        <td className="py-1 px-2 text-right">{formatCurrency(step.addedCost)}</td>
                                        <td className="py-1 px-2 text-right font-bold">{formatCPL(step.marginalCPL)}</td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="font-bold bg-green-50">
                                <tr>
                                    <td className="py-1 px-2">Total</td>
                                    <td className="py-1 px-2 text-right">{results.social.incVol}</td>
                                    <td className="py-1 px-2 text-right">-</td>
                                    <td className="py-1 px-2 text-right">{formatCurrency(results.social.incCost)}</td>
                                    <td className="py-1 px-2 text-right">{formatCPL(results.social.incCPL)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                </div>
            ) : <div></div>}
        </div>
        
        {/* --- Final Blending Calculation --- */}
        <div className="mt-6 pt-4 border-t-2 border-dashed">
            <h3 className="text-base font-semibold text-gray-800 mb-2 text-center">Final Blended Calculation</h3>
            <div className="bg-gray-50 p-3 rounded-lg text-center max-w-xl mx-auto">
                <div className="flex items-center justify-center text-sm">
                    <div className="text-blue-600">({formatCurrency(results.unbranded.incCost)})</div>
                    <div className="mx-2 text-gray-500 font-bold">+</div>
                    <div className="text-green-600">({formatCurrency(results.social.incCost)})</div>
                </div>
                <div className="w-full h-px bg-gray-300 my-1"></div>
                <div className="flex items-center justify-center text-sm">
                    <div className="text-blue-600">({formatNumber(results.unbranded.incVol)} leads)</div>
                    <div className="mx-2 text-gray-500 font-bold">+</div>
                    <div className="text-green-600">({formatNumber(results.social.incVol)} leads)</div>
                </div>

                <div className="mt-3 flex items-center justify-center">
                  <div className="text-lg font-bold text-gray-800 flex items-center">
                    <span className="text-xl">=</span>
                    <div className="ml-3 p-2 bg-yellow-100 border border-yellow-300 rounded-md">
                      {formatCPL(results.incrementalTotals.cpl)}
                    </div>
                  </div>
                </div>
            </div>
        </div>

      </div>

      {/* --- SUMMARY --- */}
      <div className="bg-green-700 rounded-lg shadow-lg p-4 text-white">
        <h2 className="text-lg font-bold mb-2">✅ Optimization Summary</h2>
        <ul className="list-disc list-inside space-y-1 text-sm">
            <li>To break even at **{formatCPL(optimizationParams.targetRPL)} RPL**...</li>
            {results.unbranded.incVol > 0 && <li>Unbranded Search requires a scaling factor of **{results.unbranded.scalingFactor.toFixed(3)}** or less.</li>}
            {results.social.incVol > 0 && <li>Paid Social requires a scaling factor of **{results.social.scalingFactor.toFixed(3)}** or less.</li>}
        </ul>
      </div>

    </div>
  );
};

export default Dashboard;