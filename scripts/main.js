Events.on(ContentInitEvent, e => {
    // Replace "mindustry-3-" with the exact "name" inside your mod.hjson + "-"
    const modPrefix = "mindustry-3-";
    const readerBlock = Vars.content.block(modPrefix + "research-reader");
    const processorBlock = Vars.content.block(modPrefix + "research_processor");
    const transmitterBlock = Vars.content.block(modPrefix + "research-transmitter");
    const receiverBlock = Vars.content.block(modPrefix + "research-receiver");

    if(readerBlock == null || processorBlock == null) return;

    const scanRange = 40; // 5 tiles
    const linkRange = 80; // 10 tiles
    const scanTimeRequired = 300; // 5 seconds
    const storageKey = modPrefix + "transmitted-blueprints";

    // Helper: save a block name to persistent cross-sector queue
    function queueBlueprint(blockName){
        let raw = Core.settings.getString(storageKey, "");
        let list = raw === "" ? [] : raw.split(",");
        if(list.indexOf(blockName) === -1){
            list.push(blockName);
            Core.settings.put(storageKey, list.join(","));
        }
    }

    // Helper: pop the next blueprint from persistent cross-sector queue
    function popBlueprint(){
        let raw = Core.settings.getString(storageKey, "");
        if(raw === "") return null;
        let list = raw.split(",");
        let next = list.shift();
        Core.settings.put(storageKey, list.join(","));
        return next;
    }

    // 1. READER: Scans derelicts and sends to local Processor OR Transmitter
    readerBlock.buildType = () => extend(Building, {
        scanTimer: 0,

        updateTile(){
            if(this.power == null || this.power.status < 0.5) return;

            let hasLocalProc = false;
            let hasTransmitter = false;

            Vars.indexer.eachBlock(this.team, this.x, this.y, linkRange, b => b.efficiency > 0.5, b => {
                if(b.block == processorBlock) hasLocalProc = true;
                if(transmitterBlock != null && b.block == transmitterBlock) hasTransmitter = true;
            });

            if(!hasLocalProc && !hasTransmitter){
                this.scanTimer = 0;
                return;
            }

            let foundDerelict = null;
            let queuedRaw = Core.settings.getString(storageKey, "");

            Vars.indexer.eachBlock(Team.derelict, this.x, this.y, scanRange, b => {
                return b.block != null &&
                       b.block.techNode != null &&
                       !b.block.unlocked() &&
                       queuedRaw.indexOf(b.block.name) === -1;
            }, b => {
                foundDerelict = b.block;
            });

            if(foundDerelict != null){
                this.scanTimer += this.edelta();
                if(Mathf.chance(0.1)) Fx.placeBlock.at(this.x, this.y);

                if(this.scanTimer >= scanTimeRequired){
                    if(hasLocalProc){
                        foundDerelict.unlock();
                        Fx.upgradeCore.at(this.x, this.y);
                        Vars.ui.showInfoToast("Researched: " + foundDerelict.localizedName, 4);
                    }else if(hasTransmitter){
                        queueBlueprint(foundDerelict.name);
                        Fx.launch.at(this.x, this.y);
                        Vars.ui.showInfoToast("Transmitted blueprint: " + foundDerelict.localizedName, 4);
                    }
                    this.scanTimer = 0;
                }
            }else{
                this.scanTimer = 0;
            }
        }
    });

    // 2. RECEIVER: Downloads queued blueprints when near a powered Research Processor
    if(receiverBlock != null){
        receiverBlock.buildType = () => extend(Building, {
            downloadTimer: 0,

            updateTile(){
                if(this.power == null || this.power.status < 0.5) return;

                let hasLocalProc = false;
                Vars.indexer.eachBlock(this.team, this.x, this.y, linkRange, b => {
                    return b.block == processorBlock && b.efficiency > 0.5;
                }, b => {
                    hasLocalProc = true;
                });

                if(!hasLocalProc){
                    this.downloadTimer = 0;
                    return;
                }

                if(Core.settings.getString(storageKey, "") !== ""){
                    this.downloadTimer += this.edelta();
                    if(this.downloadTimer >= 180){ // 3 seconds to process incoming data
                        let blockName = popBlueprint();
                        let target = Vars.content.block(blockName);
                        if(target != null && !target.unlocked()){
                            target.unlock();
                            Fx.upgradeCore.at(this.x, this.y);
                            Vars.ui.showInfoToast("Received & unlocked: " + target.localizedName, 4);
                        }
                        this.downloadTimer = 0;
                    }
                }else{
                    this.downloadTimer = 0;
                }
            }
        });
    }
});
