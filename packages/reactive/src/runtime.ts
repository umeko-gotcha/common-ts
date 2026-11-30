


/** 
 * 内部で使用するreactive内で共有される自動追従用のオブジェクト
 */
type Observer = {
    /** 実際にsetが実行する、callbackをラップした関数 */
    run: () => void;
    /** 依存元が依存先（Set<Observer>：Signalのgetで登録されるもの）を知るためのSet */
    deps: Set<Set<Observer>>;
    /** disposeされたかどうかを管理するフラグ */
    isDisposed: boolean;
    /** どうスケジュールするかを決めるための関数 */
    notify: () => void;
};


/** 
 * 自身の所有権を管理するためのオブジェクト\
 * 1つのEffectもしくはComputedごとに一つのOwnerを持つ\
 * OwnerはDisposeできない子の参照値を管理するため
 */
type Owner = {
    /** 自身のコンテキストの中に埋もれているeffectの所有権 */
    children: Set<Owner>;
    /** 自身の依存関係を消去するための関数 */
    dispose: Dispose;
};



/** 
 * 実行時に自身の依存関係をなくす関数\
 * createEffectの戻り値として得られ、実行すると以降作成したEffectは以降全ての依存関係から解除される。\
 * そのため、一度実行すると二度とそのEffectは実行されなくなり、メモリから解放される。\
 * 複数回Disposeを実行してもエラーにはならない。
 */
type Dispose = () => void;




class RuntimeObserver {

    #currentObserver: Observer | null = null;

    setCurrentObserver(observer: Observer | null) {
        this.#currentObserver = observer;
    }

    getCurrentObserver() {
        return this.#currentObserver;
    }

    /**
     * 実行時点ですでにコンテキストの実行中なら、そのコンテキストに依存関係の登録を行う
     * @param subscribers 依存性を保持しているSet
     * @returns 実行時点でコンテキストが動いているならtrue
     */
    injectAndForward(subscribers: Set<Observer>): boolean {
        if(!this.#currentObserver) {
            return false;
        }

        subscribers.add(this.#currentObserver);
        // 依存しているObserverが自身の依存先を知るため
        // 自分に依存しているObserverをグローバルに共有する
        this.#currentObserver.deps.add(subscribers);
        return true;
    }

    /**
     * Observcerをコンテキストに登録する
     * @param observer 
     * @returns 自分の実行時に代わりに保持しておく実行時点でのコンテキスト
     */
    preview(observer: Observer): Observer | null {
        // 自身の依存と自身への依存をそれぞれ解消してから処理を始める
        cleanUp(observer);
        // すでに実行中の関数があれば一度内部に保持する
        const prevObserver = this.#currentObserver;
        // グローバルに登録する
        this.#currentObserver = observer;
        return prevObserver;
    }

}

/**
 * reactiveモジュール内で共有するためのcurrentObserve\
 * createEffect実行時もしくはCompute.get(時にグローバルに関数を登録する\
 * Signalのget時に変数に関数が設定されていたらSignalの内部に登録\
 * 
 * **※誰が誰に依存しているのかを管理するためのオブジェクト**
 */
const currentObserver = new RuntimeObserver();



class RuntimeOwner {

    #currentOwner: Owner | null = null;

    setCurrentOwner(owner: Owner | null) {
        this.#currentOwner = owner;
    }

    getCurrentOwner() {
        return this.#currentOwner;
    }

    /**
     * Ownerをコンテキストに登録する
     * @param owner 
     * @returns 自分の実行の代わりに保持しておく実行時点でのコンテキスト
     */
    preview(owner: Owner): Owner | null {
        // 実行時点で自身の所有権にある参照を一旦クリアにしてから再度処理を行う
        disposeChildren(owner);
        // 自分自身をグローバルに共有しcallback内で子が
        // 自身にownerを登録できるようにする
        const prevOwner = this.#currentOwner;
        this.#currentOwner = owner;
        return prevOwner;
    }
}

/**
 * Effect、Computedが自身がネストしているかどうかを確認するためのOwnerオブジェクト
 */
const currentOwner = new RuntimeOwner();


/**
 * Observeにある依存関係を解消する
 * @param observer
 */
const cleanUp = (observer: Observer) => {
    // 依存元から自身の依存を解消する
    for(const dep of Array.from(observer.deps)) {
        dep.delete(observer);
    }
    // 依存元に渡されていたSetをリセットする
    observer.deps = new Set();
}

/**
 * 自身が所有している子が所有している所有権の初期化処理を実行する
 * @param owner 
 */
const disposeChildren = (owner: Owner) => {
    // 子が自身のdispose処理（この関数そのもの）を実行する
    for(const child of Array.from(owner.children)) {
        child.dispose();
    }
    // 実行し終えたら自信が持つネストした子の一覧を削除する
    owner.children = new Set();
}


/** 現在Computedが動いているかをカウントするためのカウンター管理用クラス */
class ComputedDepth {
    
    #count: number = 0;

    /** Computedがカウントを増やすためのメソッド */
    increment(): void {
        this.#count++;
    }

    /** Computedがカウントを減らすためのメソッド */
    decrement(): void {
        this.#count--;
    }

    /** 現在Computedの計算中かどうか */
    isComputing(): boolean {
        return this.#count !== 0;
    }
}

/** 現時点でComputedが計算中かを管理するためのカウンタ管理用変数 */
const computedDepth = new ComputedDepth();


export type { Observer, Owner, Dispose };
export { currentObserver, currentOwner, cleanUp, disposeChildren, computedDepth }